import { useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import {
  ThaiDatePicker,
  findInvalidThaiDateInput,
  focusInvalidThaiDateInput,
} from '@/components/common/ThaiDatePicker';
import { SmartCaretakerCombobox } from '@/components/common/SmartCaretakerCombobox';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import {
  getDrivePhotoDisplayUrl,
  getDrivePhotoThumbUrl,
} from '@/components/vehicles/VehiclePhotoLightbox';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import {
  driveBridgeService,
  extractGoogleDriveId,
  isValidGasExecUrl,
  validateAttachmentFile,
} from '@/services/driveBridgeService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import {
  TERMINAL_STATUS_CODES,
  VEHICLE_STATUS_MAP,
  computeVehicleStatus,
} from '@/lib/vehicleStatus';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import { getTodayIsoBangkok } from '@/lib/thaiDate';
import {
  compressVehicleImage,
  validateVehicleImageFile,
} from '@/lib/imageCompressor';
import {
  containsThaiText,
  formatAssetCodeDisplay,
  formatVehicleEditModalTitle,
  isValidAssetCode,
  normalizeEnglishUpper,
  normalizeThaiLicensePlate,
  resolveVehiclePhotoUrls,
  stripAssetCodeDigits,
} from '@/lib/vehicleFormUtils';
import { useAuthStore, isVehicleSuperAdmin } from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import type {
  AssetCategory,
  MooringPoleLinkedVessel,
  VehicleEnrichedRow,
  VehicleStatusCode,
  VehicleTypeRow,
} from '@/types/vehicle.types';

interface LinkedVesselDraft {
  key: string;
  mode: 'system' | 'manual';
  vessel_vehicle_id: string;
  fallbackLabel?: string;
  vessel_name_manual: string;
  vessel_license_no_manual: string;
  note: string;
}

function createEmptyLinkedVessel(idx: number): LinkedVesselDraft {
  return {
    key: `lv-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    mode: 'system',
    vessel_vehicle_id: '',
    vessel_name_manual: '',
    vessel_license_no_manual: '',
    note: '',
  };
}

function addOneYearIso(isoDate: string): string {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1) return '';
  const maxDayInSourceMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > maxDayInSourceMonth) return '';
  const nextYear = year + 1;
  // Clamp Feb 29 -> Feb 28 on non-leap target years
  const lastDayOfMonth = new Date(Date.UTC(nextYear, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfMonth);
  return `${nextYear}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

type BaseOperationalStatus = 'NORMAL' | 'MAINTENANCE' | 'DECOMMISSIONED' | 'DISPOSED';

type VehicleFormTab = 'basic' | 'specs' | 'org_status';

const FORM_TABS: Array<{ id: VehicleFormTab; label: string; icon: string }> = [
  { id: 'basic', label: 'ข้อมูลหลักและทะเบียน', icon: 'fa-id-card' },
  { id: 'specs', label: 'รายละเอียดและรูปภาพ', icon: 'fa-sliders' },
  { id: 'org_status', label: 'สังกัด ผู้ดูแล และสถานะ', icon: 'fa-sitemap' },
];

const TAB_ORDER: VehicleFormTab[] = ['basic', 'specs', 'org_status'];

const OPERATIONAL_STATUS_OPTIONS: Array<{
  code: BaseOperationalStatus;
  labelTh: string;
  hint: string;
}> = [
  {
    code: 'NORMAL',
    labelTh: 'ใช้งานปกติ (คำนวณ ปกติ / กำลังหมดอายุ / ขาดต่ออายุ อัตโนมัติ)',
    hint: 'ระบบจะคำนวณเป็น ปกติ, กำลังจะขาดต่ออายุ หรือ ขาดต่ออายุ ตามวันสิ้นอายุโดยอัตโนมัติ',
  },
  {
    code: 'MAINTENANCE',
    labelTh: 'อยู่ระหว่างซ่อมบำรุง (คำนวณควบคู่กับวันสิ้นอายุอัตโนมัติ)',
    hint: 'ระบบจะแสดงสถานะซ่อมบำรุงควบคู่กับการเตือนวันหมดอายุ และคงคิวติดตามไว้',
  },
  {
    code: 'DECOMMISSIONED',
    labelTh: 'ยุบสภาพรอจำหน่าย (หยุดแจ้งเตือนวันหมดอายุ)',
    hint: 'สถานะสิ้นสุด — หยุดนับเข้าคิวติดตามและการแจ้งเตือนวันหมดอายุ',
  },
  {
    code: 'DISPOSED',
    labelTh: 'จำหน่าย (หยุดแจ้งเตือนถาวร · บังคับกรอกวันที่จำหน่าย)',
    hint: 'สถานะสิ้นสุดถาวร — เฉพาะ SuperAdmin เท่านั้นที่สามารถคืนสถานะกลับได้',
  },
];

function toBaseOperationalStatus(code: VehicleStatusCode): BaseOperationalStatus {
  if (code === 'DISPOSED') return 'DISPOSED';
  if (code === 'DECOMMISSIONED') return 'DECOMMISSIONED';
  if (
    code === 'MAINTENANCE' ||
    code === 'MAINTENANCE_WARNING' ||
    code === 'MAINTENANCE_EXPIRED'
  ) {
    return 'MAINTENANCE';
  }
  return 'NORMAL';
}

const vehicleFormSchema = z.object({
  vehicle_type_id: z.string().min(1, 'กรุณาเลือกประเภทยานพาหนะ'),
  vehicle_usage_type: z.enum(['POSITION', 'CENTRAL', '']).optional(),
  license_plate: z.string().optional(),
  province: z.string().optional(),
  vessel_name: z.string().optional(),
  vessel_license_no: z.string().optional(),
  asset_name: z.string().optional(),
  license_no: z.string().optional(),
  license_issue_date: z.string().optional(),
  brand: z.string().optional(),
  model: z.string().optional(),
  asset_code: z.string().optional(),
  model_year: z.string().optional(),
  engine_cc: z.string().optional(),
  price: z.string().optional(),
  acquisition_date: z.string().optional(),
  disposal_date: z.string().optional(),
  current_expiry_date: z.string().min(1, 'กรุณาระบุวันสิ้นอายุล่าสุด'),
  office_id: z.string().optional(),
  department_id: z.string().optional(),
  division_id: z.string().optional(),
  caretaker_personnel_id: z.string().nullable().optional(),
  status_code: z.enum(['NORMAL', 'MAINTENANCE', 'DECOMMISSIONED', 'DISPOSED']),
  remarks: z.string().optional(),
});

type VehicleFormValues = z.infer<typeof vehicleFormSchema>;

const FIELD_TO_TAB: Record<keyof VehicleFormValues, VehicleFormTab> = {
  vehicle_type_id: 'basic',
  current_expiry_date: 'basic',
  vehicle_usage_type: 'basic',
  license_plate: 'basic',
  province: 'basic',
  brand: 'basic',
  model: 'basic',
  asset_code: 'basic',
  vessel_name: 'basic',
  vessel_license_no: 'basic',
  asset_name: 'basic',
  license_no: 'basic',
  license_issue_date: 'basic',
  model_year: 'specs',
  engine_cc: 'specs',
  price: 'specs',
  acquisition_date: 'specs',
  office_id: 'org_status',
  department_id: 'org_status',
  division_id: 'org_status',
  caretaker_personnel_id: 'org_status',
  status_code: 'org_status',
  disposal_date: 'org_status',
  remarks: 'org_status',
};

export interface VehicleFormModalProps {
  open: boolean;
  onClose: () => void;
  editingVehicle: VehicleEnrichedRow | null;
  vehicleTypes: VehicleTypeRow[];
  existingProvinces: string[];
  existingBrands?: string[];
  existingModels?: string[];
}

export function VehicleFormModal({
  open,
  onClose,
  editingVehicle,
  vehicleTypes,
  existingProvinces,
  existingBrands = [],
  existingModels = [],
}: VehicleFormModalProps) {
  const qc = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);
  const user = useAuthStore((s) => s.user);
  const personnel = useAuthStore((s) => s.personnel);
  const appPermission = useAuthStore((s) => s.appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);

  const [activeTab, setActiveTab] = useState<VehicleFormTab>('basic');
  const [useCaretaker, setUseCaretaker] = useState(false);
  const [showAllInOrg, setShowAllInOrg] = useState(false);
  const [vesselFile, setVesselFile] = useState<File | null>(null);
  const [licenseDocFile, setLicenseDocFile] = useState<File | null>(null);
  const [existingLicenseDocUrl, setExistingLicenseDocUrl] = useState<string | null>(null);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [photoUploadProgress, setPhotoUploadProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
  } | null>(null);
  const [linkedVessels, setLinkedVessels] = useState<LinkedVesselDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const licenseDocInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoUploadSessionRef = useRef(0);
  const isUploadingPhotosRef = useRef(false);

  const isUploadingPhotos = photoUploadProgress !== null;

  const { settings } = useAppSettings(open);
  const warningDays = settings.warningDaysBefore;
  const maxFileMb = settings.maxFileMb;
  const driveBridgeUrl = settings.gasDriveBridgeUrl;
  const vesselFolderId = settings.vesselLicenseFolderId;
  const activityFolderId = settings.activityFolderId;
  const vehiclePhotoFolderId = settings.vehiclePhotoFolderId;
  const canUploadVesselFile = Boolean(
    isValidGasExecUrl(driveBridgeUrl) && extractGoogleDriveId(vesselFolderId)
  );
  const canUploadOtherDocFile = Boolean(
    isValidGasExecUrl(driveBridgeUrl) && extractGoogleDriveId(activityFolderId)
  );
  const canUploadVehiclePhoto = Boolean(
    isValidGasExecUrl(driveBridgeUrl) && extractGoogleDriveId(vehiclePhotoFolderId)
  );

  // Invalidate any in-flight photo upload session on unmount
  useEffect(() => {
    return () => {
      photoUploadSessionRef.current += 1;
      isUploadingPhotosRef.current = false;
    };
  }, []);

  const { data: orgUnits = [], isLoading: loadingOrgUnits } = useQuery({
    queryKey: QUERY_KEYS.portalOrgUnits,
    queryFn: portalDirectoryService.listOrgUnits,
    enabled: open,
    staleTime: 5 * 60_000,
  });

  const {
    register,
    control,
    handleSubmit,
    watch,
    getValues,
    reset,
    setValue,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<VehicleFormValues>({
    resolver: zodResolver(vehicleFormSchema),
    defaultValues: {
      vehicle_type_id: '',
      vehicle_usage_type: '',
      asset_code: '',
      status_code: 'NORMAL',
      current_expiry_date: '',
    },
  });

  const watchedTypeId = watch('vehicle_type_id');
  const watchedOfficeId = watch('office_id');
  const watchedDeptId = watch('department_id');
  const watchedStatus = watch('status_code');
  const watchedExpiry = watch('current_expiry_date');
  const watchedAssetCode = watch('asset_code');

  // Scoped Org Units hierarchy (Lv2 สำนักงาน/กอง -> Lv3 ส่วน/ฝ่าย -> Lv4 กลุ่มงาน)
  const isUnassignedAdmin = Boolean(!isSuper && user?.role === 'ADMIN' && !user.admin_scope);

  const scopedDeptId = useMemo(() => {
    if (isSuper) return null;
    if (user?.role === 'ADMIN' && user.admin_scope?.scope_level_no === 3) {
      return user.admin_scope.org_unit_id;
    }
    if (user?.role !== 'ADMIN' && personnel?.department_id) {
      return personnel.department_id;
    }
    return null;
  }, [isSuper, user, personnel]);

  const scopedOfficeId = useMemo(() => {
    if (isSuper) return null;
    if (user?.role === 'ADMIN' && user.admin_scope?.scope_level_no === 2) {
      return user.admin_scope.org_unit_id;
    }
    if (user?.role === 'ADMIN' && user.admin_scope?.scope_level_no === 3) {
      if (user.admin_scope.parent_office_id) return user.admin_scope.parent_office_id;
    }
    if (scopedDeptId) {
      const deptNode = orgUnits.find((u) => u.id === scopedDeptId);
      if (deptNode?.parent_id) return deptNode.parent_id;
    }
    if (user?.role !== 'ADMIN' && personnel?.office_id) {
      return personnel.office_id;
    }
    return null;
  }, [isSuper, user, personnel, scopedDeptId, orgUnits]);

  const isOfficeLocked = Boolean(!isSuper && scopedOfficeId);
  const isDeptLocked = Boolean(!isSuper && scopedDeptId);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      photoUploadSessionRef.current += 1;
      isUploadingPhotosRef.current = false;
      setPhotoUploadProgress(null);
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setActiveTab('basic');
    setFormError(null);
    setVesselFile(null);
    setLicenseDocFile(null);
    setPhotoUploadProgress(null);
    if (licenseDocInputRef.current) licenseDocInputRef.current.value = '';
    if (photoInputRef.current) photoInputRef.current.value = '';
    setShowAllInOrg(false);

    if (editingVehicle) {
      setUseCaretaker(Boolean(editingVehicle.caretaker_personnel_id));
      setExistingLicenseDocUrl(editingVehicle.license_doc_url ?? null);
      setPhotoUrls(resolveVehiclePhotoUrls(editingVehicle));
      const initialLinked: LinkedVesselDraft[] = (editingVehicle.linked_vessels ?? []).map(
        (lv, idx) => ({
          key: lv.id || `lv-edit-${idx}`,
          mode: lv.vessel_vehicle_id ? 'system' : 'manual',
          vessel_vehicle_id: lv.vessel_vehicle_id || '',
          fallbackLabel: lv.vessel_vehicle_id
            ? `${lv.vessel_name || lv.vessel_vehicle_id}${lv.vessel_license_no ? ` (${lv.vessel_license_no})` : ''}`
            : undefined,
          vessel_name_manual: lv.vessel_vehicle_id ? '' : lv.vessel_name_manual || lv.vessel_name || '',
          vessel_license_no_manual: lv.vessel_vehicle_id
            ? ''
            : lv.vessel_license_no_manual || lv.vessel_license_no || '',
          note: lv.note || '',
        })
      );
      setLinkedVessels(initialLinked);

      const freshStatus = editingVehicle.computed_status_code || editingVehicle.status_code;
      reset({
        vehicle_type_id: editingVehicle.vehicle_type_id,
        vehicle_usage_type:
          editingVehicle.vehicle_usage_type === 'POSITION' ? 'POSITION' : 'CENTRAL',
        license_plate: editingVehicle.license_plate || '',
        province: editingVehicle.province ?? '',
        vessel_name: editingVehicle.vessel_name || '',
        vessel_license_no: editingVehicle.vessel_license_no || '',
        asset_name: editingVehicle.asset_name || '',
        license_no: editingVehicle.license_no || '',
        license_issue_date: editingVehicle.license_issue_date || '',
        brand: editingVehicle.brand || '',
        model: editingVehicle.model || '',
        asset_code: formatAssetCodeDisplay(editingVehicle.asset_code),
        model_year: editingVehicle.model_year != null ? String(editingVehicle.model_year) : '',
        engine_cc: editingVehicle.engine_cc != null ? String(editingVehicle.engine_cc) : '',
        price: editingVehicle.price != null ? String(editingVehicle.price) : '',
        acquisition_date: editingVehicle.acquisition_date || '',
        disposal_date: editingVehicle.disposal_date || '',
        current_expiry_date: editingVehicle.current_expiry_date || '',
        office_id: editingVehicle.office_id || '',
        department_id: editingVehicle.department_id || '',
        division_id: editingVehicle.division_id || '',
        caretaker_personnel_id: editingVehicle.caretaker_personnel_id || null,
        status_code: toBaseOperationalStatus(freshStatus),
        remarks: editingVehicle.remarks || '',
      });
    } else {
      setUseCaretaker(false);
      setExistingLicenseDocUrl(null);
      setPhotoUrls([]);
      setLinkedVessels([]);
      const defaultOfficeId =
        scopedOfficeId ||
        (user?.admin_scope?.scope_level_no === 2
          ? user.admin_scope.org_unit_id
          : personnel?.office_id || '');

      // Only prefill personnel.department_id if it belongs to defaultOfficeId
      const personnelDeptMatchesOffice =
        !defaultOfficeId || !personnel?.office_id || personnel.office_id === defaultOfficeId;
      const defaultDeptId =
        scopedDeptId ||
        (user?.admin_scope?.scope_level_no === 3
          ? user.admin_scope.org_unit_id
          : personnelDeptMatchesOffice
            ? personnel?.department_id || ''
            : '');

      reset({
        vehicle_type_id: '',
        vehicle_usage_type: '',
        license_plate: '',
        province: settings.defaultProvince,
        vessel_name: '',
        vessel_license_no: '',
        asset_name: '',
        license_no: '',
        license_issue_date: '',
        brand: '',
        model: '',
        asset_code: '',
        model_year: '',
        engine_cc: '',
        price: '',
        acquisition_date: '',
        disposal_date: '',
        current_expiry_date: '',
        office_id: defaultOfficeId,
        department_id: defaultDeptId,
        division_id: '',
        caretaker_personnel_id: null,
        status_code: 'NORMAL',
        remarks: '',
      });
    }
  }, [
    open,
    editingVehicle,
    personnel,
    user,
    scopedOfficeId,
    scopedDeptId,
    settings.defaultProvince,
    reset,
  ]);

  // Auto-sync parent office_id for Lv3 scoped admin once orgUnits loads
  useEffect(() => {
    if (open && !editingVehicle && scopedOfficeId && !watchedOfficeId) {
      setValue('office_id', scopedOfficeId);
    }
  }, [open, editingVehicle, scopedOfficeId, watchedOfficeId, setValue]);

  const selectedType = useMemo(
    () => vehicleTypes.find((t) => t.id === watchedTypeId) ?? null,
    [vehicleTypes, watchedTypeId]
  );
  const selectedCategory: AssetCategory =
    selectedType?.asset_category ?? (selectedType?.is_vessel ? 'VESSEL' : 'CAR');
  const isVessel = selectedCategory === 'VESSEL';
  const isOther = selectedCategory === 'OTHER';
  const isCar = !isVessel && !isOther;

  const { data: allVehiclesForLink = [] } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
    enabled: open && isOther,
    staleTime: 60_000,
  });

  const systemVesselOptions = useMemo(
    () =>
      allVehiclesForLink.filter(
        (v) =>
          (v.is_vessel || v.asset_category === 'VESSEL') &&
          v.id !== editingVehicle?.id
      ),
    [allVehiclesForLink, editingVehicle?.id]
  );

  const offices = useMemo(() => {
    const lv2 = orgUnits.filter((u) => u.level_no === 2);
    if (scopedOfficeId) {
      return lv2.filter((u) => u.id === scopedOfficeId);
    }
    return lv2;
  }, [orgUnits, scopedOfficeId]);

  const departments = useMemo(() => {
    let lv3 = orgUnits.filter((u) => u.level_no === 3);
    if (watchedOfficeId) {
      lv3 = lv3.filter((u) => u.parent_id === watchedOfficeId);
    }
    if (scopedDeptId) {
      lv3 = lv3.filter((u) => u.id === scopedDeptId);
    }
    return lv3;
  }, [orgUnits, watchedOfficeId, scopedDeptId]);

  const divisions = useMemo(() => {
    if (!watchedDeptId) return [];
    return orgUnits.filter((u) => u.level_no === 4 && u.parent_id === watchedDeptId);
  }, [orgUnits, watchedDeptId]);

  // Caretaker requirement: require Lv3 (ส่วน/ฝ่าย) unless selected Lv2 office has 0 Lv3 children
  const officeHasNoDepts = Boolean(watchedOfficeId && !loadingOrgUnits && departments.length === 0);
  const canSelectCaretaker = Boolean(watchedDeptId || officeHasNoDepts);
  const caretakerQueryOfficeId = watchedDeptId ? null : officeHasNoDepts ? watchedOfficeId : null;
  const caretakerQueryDeptId = watchedDeptId || null;

  // PDPA-safe RPC caretaker candidates (no 500-row limit, works for SuperAdmin & Admin Lv2/Lv3)
  const {
    data: caretakerCandidates = [],
    isLoading: loadingPersonnel,
    error: caretakerError,
    refetch: refetchCaretakers,
  } = useQuery({
    queryKey: QUERY_KEYS.caretakerCandidates(caretakerQueryOfficeId, caretakerQueryDeptId),
    queryFn: () =>
      vehicleService.listCaretakerCandidates({
        officeId: caretakerQueryOfficeId,
        departmentId: caretakerQueryDeptId,
      }),
    enabled: open && useCaretaker && canSelectCaretaker,
    staleTime: 2 * 60_000,
  });

  const selectedOrgLabel = useMemo(() => {
    if (watchedDeptId) {
      return orgUnits.find((u) => u.id === watchedDeptId)?.name_th || editingVehicle?.department_name || 'ส่วน/ฝ่ายที่เลือก';
    }
    if (watchedOfficeId) {
      return orgUnits.find((u) => u.id === watchedOfficeId)?.name_th || editingVehicle?.office_name || 'สำนักงานที่เลือก';
    }
    return 'ส่วนราชการที่เลือก';
  }, [watchedDeptId, watchedOfficeId, orgUnits, editingVehicle]);

  const editingCaretakerFallback = useMemo(() => {
    if (!editingVehicle?.caretaker_name) return null;
    const pos = formatVehicleCaretakerPositionLevel(editingVehicle);
    return pos ? `${editingVehicle.caretaker_name}, ${pos}` : editingVehicle.caretaker_name;
  }, [editingVehicle]);

  // Terminal-state guard: only SuperAdmin may restore DISPOSED / DECOMMISSIONED
  const allowedOperationalOptions = useMemo(() => {
    if (isSuper || !editingVehicle) return OPERATIONAL_STATUS_OPTIONS;
    if (editingVehicle.status_code === 'DISPOSED') {
      return OPERATIONAL_STATUS_OPTIONS.filter((o) => o.code === 'DISPOSED');
    }
    if (editingVehicle.status_code === 'DECOMMISSIONED') {
      return OPERATIONAL_STATUS_OPTIONS.filter(
        (o) => o.code === 'DECOMMISSIONED' || o.code === 'DISPOSED'
      );
    }
    return OPERATIONAL_STATUS_OPTIONS;
  }, [isSuper, editingVehicle]);

  const isStatusTerminalLocked = Boolean(
    !isSuper && editingVehicle && TERMINAL_STATUS_CODES.has(editingVehicle.status_code)
  );

  const effectivePreviewStatus = useMemo<VehicleStatusCode>(() => {
    const isMaint = watchedStatus === 'MAINTENANCE';
    return computeVehicleStatus({
      expiryDateIso: watchedExpiry,
      isUnderMaintenance: isMaint,
      currentStatus: watchedStatus,
      warningDays,
    });
  }, [watchedExpiry, watchedStatus, warningDays]);

  const tabHasError = useMemo(() => {
    const errorKeys = Object.keys(errors) as Array<keyof VehicleFormValues>;
    return {
      basic: errorKeys.some((k) => FIELD_TO_TAB[k] === 'basic'),
      specs: errorKeys.some((k) => FIELD_TO_TAB[k] === 'specs'),
      org_status: errorKeys.some((k) => FIELD_TO_TAB[k] === 'org_status'),
    };
  }, [errors]);

  const handleSetPrimaryPhoto = (index: number) => {
    setPhotoUrls((prev) => {
      if (index <= 0 || index >= prev.length) return prev;
      const selected = prev[index];
      return [selected, ...prev.slice(0, index), ...prev.slice(index + 1)];
    });
  };

  const handleRemovePhoto = (index: number) => {
    setPhotoUrls((prev) => prev.filter((_, i) => i !== index));
  };

  const handlePhotoFilesSelected = async (fileList: FileList | null) => {
    if (isUploadingPhotosRef.current) return;
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;

    const validFiles: File[] = [];
    const invalidMessages: string[] = [];

    for (const file of files) {
      const validationErr = validateVehicleImageFile(file);
      if (validationErr) {
        invalidMessages.push(`${file.name}: ${validationErr}`);
      } else {
        validFiles.push(file);
      }
    }

    if (invalidMessages.length > 0) {
      showToast(`ข้ามไฟล์ที่ไม่ถูกต้อง: ${invalidMessages.join(' · ')}`, 'warning');
    }

    if (validFiles.length === 0) return;

    setFormError(null);
    isUploadingPhotosRef.current = true;
    const sessionId = photoUploadSessionRef.current;
    let succeededCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < validFiles.length; i++) {
        if (photoUploadSessionRef.current !== sessionId) return;
        const rawFile = validFiles[i];
        setPhotoUploadProgress({
          current: i + 1,
          total: validFiles.length,
          fileName: rawFile.name,
        });

        try {
          const compressed = await compressVehicleImage(rawFile);
          if (photoUploadSessionRef.current !== sessionId) return;

          const currentValues = getValues();
          const vehicleCode = editingVehicle?.vehicle_code || 'NEW-VEHICLE';
          const photoLabel = isOther
            ? currentValues.asset_name?.trim() || currentValues.license_no?.trim() || vehicleCode
            : isVessel
              ? currentValues.vessel_license_no?.trim() ||
                currentValues.vessel_name?.trim() ||
                vehicleCode
              : normalizeThaiLicensePlate(currentValues.license_plate || '') || vehicleCode;

          const uploadRes = await driveBridgeService.uploadFile({
            bridgeUrl: driveBridgeUrl,
            folderIdOrUrl: vehiclePhotoFolderId,
            vehicleCode,
            vehicleLabel: photoLabel,
            level1FolderLabel: photoLabel,
            existingFolderId: null,
            targetType: 'vehicle_photo',
            file: compressed.file,
            maxFileMb,
          });

          if (photoUploadSessionRef.current !== sessionId) return;
          const uploadedUrl = String(uploadRes.url || '').trim();
          if (!uploadedUrl) {
            throw new Error('ไม่ได้รับลิงก์รูปภาพจาก Google Drive');
          }
          setPhotoUrls((prev) => (prev.includes(uploadedUrl) ? prev : [...prev, uploadedUrl]));
          succeededCount += 1;
        } catch (err) {
          if (photoUploadSessionRef.current !== sessionId) return;
          failedCount += 1;
          showToast(
            `อัปโหลดรูป "${rawFile.name}" ไม่สำเร็จ: ${
              err instanceof Error ? err.message : 'กรุณาลองใหม่'
            }`,
            'warning'
          );
        }
      }

      if (photoUploadSessionRef.current === sessionId && succeededCount > 0 && failedCount === 0) {
        showToast(`บีบอัดและอัปโหลดรูปยานพาหนะเรียบร้อยแล้ว (${succeededCount} รูป)`, 'success');
      }
    } finally {
      if (photoUploadSessionRef.current === sessionId) {
        isUploadingPhotosRef.current = false;
        setPhotoUploadProgress(null);
      }
    }
  };

  const assetCodeDigitsCount = stripAssetCodeDigits(watchedAssetCode || '').length;

  const failValidation = (
    tab: VehicleFormTab,
    message: string,
    fieldName?: keyof VehicleFormValues
  ) => {
    setActiveTab(tab);
    setFormError(message);
    if (fieldName) {
      setError(fieldName, { type: 'manual', message });
    }
  };

  const onInvalid = (fieldErrors: FieldErrors<VehicleFormValues>) => {
    const errorKeys = Object.keys(fieldErrors) as Array<keyof VehicleFormValues>;
    if (errorKeys.length === 0) return;
    for (const tab of TAB_ORDER) {
      const firstKey = errorKeys.find((k) => FIELD_TO_TAB[k] === tab);
      if (firstKey) {
        setActiveTab(tab);
        const msg = fieldErrors[firstKey]?.message;
        setFormError(msg ? String(msg) : 'กรุณาตรวจสอบข้อมูลที่จำเป็นให้ครบถ้วน');
        break;
      }
    }
  };

  const onSubmit = async (values: VehicleFormValues) => {
    if (isUploadingPhotos) {
      setFormError('กรุณารอให้การอัปโหลดรูปภาพเสร็จสิ้นก่อนบันทึกข้อมูล');
      return;
    }
    setFormError(null);

    if (isUnassignedAdmin) {
      setFormError('บัญชี Admin ของท่านยังไม่ได้กำหนดขอบเขตสังกัดใน Portal SSO กรุณาติดต่อ SuperAdmin');
      return;
    }

    const formRoot = document.getElementById('vehicle-form-root');
    const invalidDateEl = findInvalidThaiDateInput(formRoot);
    if (invalidDateEl) {
      const panelTab = invalidDateEl
        .closest('[data-tab-panel]')
        ?.getAttribute('data-tab-panel') as VehicleFormTab | null;
      if (panelTab && TAB_ORDER.includes(panelTab)) {
        setActiveTab(panelTab);
      }
      focusInvalidThaiDateInput(formRoot);
      setFormError('กรุณาตรวจสอบรูปแบบวันที่ พ.ศ. ให้ถูกต้อง');
      return;
    }

    // Tab 1: Category-specific primary validations
    let normalizedPlate = '';
    let normalizedBrand = '';
    let normalizedModel = '';

    if (isOther) {
      if (!values.asset_name?.trim()) {
        failValidation('basic', 'กรุณาระบุชื่อเสาผูกเรือ / ชื่อทรัพย์สิน', 'asset_name');
        return;
      }
    } else if (isVessel) {
      if (!values.vessel_name?.trim()) {
        failValidation('basic', 'กรุณาระบุชื่อเรือสำหรับยานพาหนะประเภทเรือ', 'vessel_name');
        return;
      }
    } else {
      // CAR validations
      if (values.vehicle_usage_type !== 'POSITION' && values.vehicle_usage_type !== 'CENTRAL') {
        failValidation('basic', 'กรุณาเลือกประเภทการใช้รถ (แบบ 1 หรือ แบบ 2)', 'vehicle_usage_type');
        return;
      }

      normalizedPlate = normalizeThaiLicensePlate(values.license_plate || '');
      if (!normalizedPlate) {
        failValidation('basic', 'กรุณาระบุหมายเลขทะเบียนรถ', 'license_plate');
        return;
      }
      setValue('license_plate', normalizedPlate);

      if (!values.province?.trim()) {
        failValidation('basic', 'กรุณาระบุจังหวัด', 'province');
        return;
      }

      const rawBrand = (values.brand || '').trim();
      if (!rawBrand) {
        failValidation('basic', 'กรุณาระบุยี่ห้อ (ภาษาอังกฤษ)', 'brand');
        return;
      }
      if (containsThaiText(rawBrand)) {
        failValidation('basic', 'กรุณากรอก ยี่ห้อ เป็นภาษาอังกฤษ', 'brand');
        return;
      }
      normalizedBrand = normalizeEnglishUpper(rawBrand);
      setValue('brand', normalizedBrand);

      const rawModel = (values.model || '').trim();
      if (!rawModel) {
        failValidation('basic', 'กรุณาระบุรุ่น (ภาษาอังกฤษ)', 'model');
        return;
      }
      if (containsThaiText(rawModel)) {
        failValidation('basic', 'กรุณากรอก รุ่น เป็นภาษาอังกฤษ', 'model');
        return;
      }
      normalizedModel = normalizeEnglishUpper(rawModel);
      setValue('model', normalizedModel);
    }

    // Optional 25-digit asset_code (applies to all categories in Tab 1)
    const rawAssetCode = (values.asset_code || '').trim();
    if (rawAssetCode && !isValidAssetCode(rawAssetCode)) {
      failValidation(
        'basic',
        'หมายเลขครุภัณฑ์ต้องเป็นตัวเลขครบ 25 หลัก (รูปแบบ xxxx-xxxxxxxx-xxxxxxxx-xxxxx)',
        'asset_code'
      );
      return;
    }
    const normalizedAssetCode = rawAssetCode ? stripAssetCodeDigits(rawAssetCode) : null;

    // Tab 2: Specs numeric validations
    const parsedYear = values.model_year?.trim() ? Number(values.model_year) : null;
    if (parsedYear !== null && (!Number.isInteger(parsedYear) || parsedYear < 1950 || parsedYear > 2650)) {
      failValidation('specs', 'ปีที่จดทะเบียนไม่ถูกต้อง (กรุณาระบุตัวเลขปี เช่น 2566 หรือ 2023)', 'model_year');
      return;
    }

    const parsedCc = values.engine_cc?.trim() ? Number(values.engine_cc) : null;
    if (parsedCc !== null && (!Number.isFinite(parsedCc) || parsedCc < 0)) {
      failValidation('specs', 'ความจุกระบอกสูบ (CC) ต้องเป็นตัวเลขที่ไม่ติดลบ', 'engine_cc');
      return;
    }

    const parsedPrice = values.price?.trim() ? Number(values.price) : null;
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      failValidation('specs', 'ราคา (บาท) ต้องเป็นตัวเลขที่ไม่ติดลบ', 'price');
      return;
    }

    // Tab 3: Org, Caretaker & Status validations
    if (useCaretaker && !values.caretaker_personnel_id) {
      failValidation('org_status', 'กรุณาเลือกผู้ดูแลจากรายชื่อ หรือปิดสวิตช์ระบุตัวบุคคลผู้ดูแล', 'caretaker_personnel_id');
      return;
    }

    if (values.status_code === 'DISPOSED' && !values.disposal_date) {
      failValidation('org_status', 'กรุณาระบุวันที่จำหน่ายเมื่อเลือกสถานะ "จำหน่าย"', 'disposal_date');
      return;
    }

    if (!isSuper && editingVehicle && TERMINAL_STATUS_CODES.has(editingVehicle.status_code)) {
      const allowedNext: BaseOperationalStatus[] =
        editingVehicle.status_code === 'DECOMMISSIONED'
          ? ['DECOMMISSIONED', 'DISPOSED']
          : ['DISPOSED'];
      if (!allowedNext.includes(values.status_code)) {
        failValidation(
          'org_status',
          'เฉพาะผู้ดูแลระบบสูงสุด (SuperAdmin) เท่านั้นที่สามารถคืนสถานะจากยุบสภาพหรือจำหน่ายได้',
          'status_code'
        );
        return;
      }
    }

    // Ensure office_id is populated when a Lv3 department is chosen
    let resolvedOfficeId = values.office_id || null;
    if (!resolvedOfficeId && values.department_id) {
      const deptNode = orgUnits.find((u) => u.id === values.department_id);
      if (deptNode?.parent_id) resolvedOfficeId = deptNode.parent_id;
    }

    setSubmitting(true);
    try {
      const isMaint = values.status_code === 'MAINTENANCE';
      const computedStatus = computeVehicleStatus({
        expiryDateIso: values.current_expiry_date,
        isUnderMaintenance: isMaint,
        currentStatus: values.status_code,
        warningDays,
      });

      const basePayload = {
        vehicle_type_id: values.vehicle_type_id,
        vehicle_usage_type: (isCar && values.vehicle_usage_type === 'POSITION'
          ? 'POSITION'
          : 'CENTRAL') as 'POSITION' | 'CENTRAL',
        license_plate: isCar ? normalizedPlate : null,
        province: isCar ? values.province?.trim() || null : null,
        vessel_name: isVessel ? values.vessel_name?.trim() || null : null,
        vessel_license_no: isVessel ? values.vessel_license_no?.trim() || null : null,
        asset_name: isOther ? values.asset_name?.trim() || null : null,
        license_no: isOther ? values.license_no?.trim() || null : null,
        license_issue_date: isOther ? values.license_issue_date || null : null,
        license_doc_url: isOther ? existingLicenseDocUrl : null,
        brand: isCar ? normalizedBrand : null,
        model: isCar ? normalizedModel : null,
        asset_code: normalizedAssetCode,
        photo_urls: photoUrls,
        photo_url: photoUrls[0] ?? null,
        model_year: isCar ? parsedYear : null,
        engine_cc: isCar ? parsedCc : null,
        price: isCar ? parsedPrice : null,
        acquisition_date: values.acquisition_date || null,
        disposal_date: values.status_code === 'DISPOSED' ? values.disposal_date || null : null,
        current_expiry_date: values.current_expiry_date,
        office_id: resolvedOfficeId,
        department_id: values.department_id || null,
        division_id: values.division_id || null,
        caretaker_personnel_id: useCaretaker ? values.caretaker_personnel_id || null : null,
        status_code: computedStatus,
        is_under_maintenance: isMaint,
        attachment_folder_id: editingVehicle?.attachment_folder_id ?? null,
        latest_file_url: editingVehicle?.latest_file_url ?? null,
        remarks: values.remarks?.trim() || null,
      };

      const linkedVesselsPayload: MooringPoleLinkedVessel[] = isOther
        ? linkedVessels.map((lv, idx) => ({
            vessel_vehicle_id: lv.mode === 'system' ? lv.vessel_vehicle_id || null : null,
            vessel_name_manual: lv.mode === 'manual' ? lv.vessel_name_manual.trim() || null : null,
            vessel_license_no_manual:
              lv.mode === 'manual' ? lv.vessel_license_no_manual.trim() || null : null,
            note: lv.note.trim() || null,
            sort_order: idx + 1,
          }))
        : [];

      if (editingVehicle) {
        let attachmentFolderId = editingVehicle.attachment_folder_id ?? null;
        let latestFileUrl = editingVehicle.latest_file_url ?? null;
        let licenseDocUrl = isOther ? existingLicenseDocUrl : null;

        // If user explicitly removed the existing license doc on an OTHER asset, clear matching latest_file_url too
        if (
          isOther &&
          !licenseDocFile &&
          !existingLicenseDocUrl &&
          editingVehicle.license_doc_url &&
          latestFileUrl === editingVehicle.license_doc_url
        ) {
          latestFileUrl = null;
        }

        if (isVessel && vesselFile) {
          const level1Label =
            values.vessel_license_no?.trim() || values.vessel_name?.trim() || editingVehicle.vehicle_code;
          const uploadRes = await driveBridgeService.uploadFile({
            bridgeUrl: driveBridgeUrl,
            folderIdOrUrl: vesselFolderId,
            vehicleCode: editingVehicle.vehicle_code,
            vehicleLabel: values.vessel_name?.trim() || 'vessel',
            level1FolderLabel: level1Label,
            existingFolderId: null,
            targetType: 'vessel_license',
            file: vesselFile,
            maxFileMb,
          });
          attachmentFolderId = uploadRes.folderId || attachmentFolderId;
          latestFileUrl = uploadRes.url;
        } else if (isOther && licenseDocFile) {
          const folderLabel =
            values.asset_name?.trim() || values.license_no?.trim() || 'เสาผูกเรือ';
          const uploadRes = await driveBridgeService.uploadFile({
            bridgeUrl: driveBridgeUrl,
            folderIdOrUrl: activityFolderId,
            vehicleCode: editingVehicle.vehicle_code,
            vehicleLabel: folderLabel,
            level1FolderLabel: folderLabel,
            recordDate: values.license_issue_date || getTodayIsoBangkok(),
            existingFolderId: null,
            targetType: 'activity',
            file: licenseDocFile,
            maxFileMb,
          });
          attachmentFolderId = uploadRes.folderId || attachmentFolderId;
          licenseDocUrl = uploadRes.url;
          latestFileUrl = uploadRes.url;
        }

        await vehicleService.updateVehicle(editingVehicle.id, {
          ...basePayload,
          license_doc_url: licenseDocUrl,
          attachment_folder_id: attachmentFolderId,
          latest_file_url: latestFileUrl,
        });

        if (
          isOther ||
          (editingVehicle.linked_vessels_count ?? 0) > 0 ||
          (editingVehicle.linked_vessels?.length ?? 0) > 0
        ) {
          await vehicleService.syncMooringPoleVessels(editingVehicle.id, linkedVesselsPayload);
        }

        showToast('บันทึกการแก้ไขข้อมูลยานพาหนะเรียบร้อยแล้ว', 'success');
      } else {
        // Create vehicle first to obtain real `VHxxxx` code (prevents `NEW-VESSEL` folder & orphan files)
        const created = await vehicleService.createVehicle(basePayload);
        const partialWarnings: string[] = [];

        if (isOther && linkedVesselsPayload.length > 0) {
          try {
            await vehicleService.syncMooringPoleVessels(created.id, linkedVesselsPayload);
          } catch (linkErr) {
            partialWarnings.push(
              `บันทึกรายการเรือที่ผูกไม่สำเร็จ: ${
                linkErr instanceof Error ? linkErr.message : 'กรุณาเพิ่มใหม่ในหน้าแก้ไข'
              }`
            );
          }
        }

        if (isVessel && vesselFile) {
          try {
            const level1Label =
              values.vessel_license_no?.trim() || values.vessel_name?.trim() || created.vehicle_code;
            const uploadRes = await driveBridgeService.uploadFile({
              bridgeUrl: driveBridgeUrl,
              folderIdOrUrl: vesselFolderId,
              vehicleCode: created.vehicle_code,
              vehicleLabel: values.vessel_name?.trim() || 'vessel',
              level1FolderLabel: level1Label,
              existingFolderId: null,
              targetType: 'vessel_license',
              file: vesselFile,
              maxFileMb,
            });
            await vehicleService.updateVehicleAttachment(created.id, {
              attachment_folder_id: uploadRes.folderId || null,
              latest_file_url: uploadRes.url,
            });
          } catch (uploadErr) {
            partialWarnings.push(
              `อัปโหลดไฟล์ใบอนุญาตเรือไม่สำเร็จ: ${
                uploadErr instanceof Error ? uploadErr.message : 'กรุณาแนบใหม่ในหน้าแก้ไข'
              }`
            );
          }
        } else if (isOther && licenseDocFile) {
          try {
            const folderLabel =
              values.asset_name?.trim() || values.license_no?.trim() || 'เสาผูกเรือ';
            const uploadRes = await driveBridgeService.uploadFile({
              bridgeUrl: driveBridgeUrl,
              folderIdOrUrl: activityFolderId,
              vehicleCode: created.vehicle_code,
              vehicleLabel: folderLabel,
              level1FolderLabel: folderLabel,
              recordDate: values.license_issue_date || getTodayIsoBangkok(),
              existingFolderId: null,
              targetType: 'activity',
              file: licenseDocFile,
              maxFileMb,
            });
            await vehicleService.updateVehicleAttachment(created.id, {
              attachment_folder_id: uploadRes.folderId || null,
              latest_file_url: uploadRes.url,
              license_doc_url: uploadRes.url,
            });
          } catch (uploadErr) {
            partialWarnings.push(
              `อัปโหลดไฟล์ใบอนุญาตไม่สำเร็จ: ${
                uploadErr instanceof Error ? uploadErr.message : 'กรุณาแนบใหม่ในหน้าแก้ไข'
              }`
            );
          }
        }

        if (partialWarnings.length > 0) {
          showToast(
            `บันทึกข้อมูล ${created.vehicle_code} แล้ว แต่${partialWarnings.join(' · ')}`,
            'warning'
          );
        } else {
          showToast(`เพิ่มข้อมูลยานพาหนะ ${created.vehicle_code} เรียบร้อยแล้ว`, 'success');
        }
      }

      await qc.invalidateQueries({ queryKey: QUERY_KEYS.vehicles });
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.schemaHealth });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลยานพาหนะได้');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ResponsiveModal
      open={open}
      onClose={onClose}
      title={editingVehicle ? formatVehicleEditModalTitle(editingVehicle) : 'เพิ่มยานพาหนะราชการใหม่'}
      subtitle={
        isOther
          ? 'โหมดข้อมูลทรัพย์สินอื่นๆ (เช่น เสาผูกเรือ) ใบอนุญาต และรายการเรือที่ผูก'
          : isVessel
            ? 'โหมดข้อมูลเรือราชการและใบอนุญาตใช้เรือ'
            : 'โหมดข้อมูลรถราชการและข้อมูลทางเทคนิค'
      }
      icon={isOther ? selectedType?.icon_name || 'fa-anchor' : isVessel ? 'fa-ship' : 'fa-car-side'}
      size="xl"
      panelClassName="h-[92dvh] sm:h-[680px] sm:max-h-[90dvh]"
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      preventBackdropClose={submitting || isUploadingPhotos}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || isUploadingPhotos}
            className="bma-btn-outline"
          >
            ยกเลิก
          </button>
          <button
            type="submit"
            form="vehicle-form-root"
            disabled={submitting || isUploadingPhotos || isUnassignedAdmin}
            className="bma-btn-primary"
          >
            <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`} />
            <span>{submitting ? 'กำลังบันทึก...' : editingVehicle ? 'บันทึกการแก้ไข' : 'เพิ่มยานพาหนะ'}</span>
          </button>
        </>
      }
    >
      <form id="vehicle-form-root" onSubmit={handleSubmit(onSubmit, onInvalid)} className="flex-1 min-h-0 flex flex-col">
        {/* Top Pinned Section: Warnings / Errors + 3-Tab Navigation Bar */}
        <div className="shrink-0 px-5 pt-4 pb-3 space-y-3 border-b border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
          {isUnassignedAdmin && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <i className="fa-solid fa-triangle-exclamation mt-0.5" />
              <span>
                บัญชี <strong>Admin</strong> ของท่านยังไม่ได้รับการกำหนดขอบเขตสังกัด (สำนักงาน/กอง หรือ ส่วน/ฝ่าย) ในระบบ Portal SSO-VR จึงยังไม่สามารถบันทึกข้อมูลยานพาหนะได้
              </span>
            </div>
          )}

          {formError && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2.5">
              <i className="fa-solid fa-circle-exclamation mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* 3-Tab Navigation Bar */}
          <div
            role="tablist"
            aria-label="หมวดหมู่แบบฟอร์มยานพาหนะ"
            className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-1.5"
          >
            {FORM_TABS.map((tab, idx) => {
              const isActive = activeTab === tab.id;
              const hasErr = tabHasError[tab.id];
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold transition ${
                    isActive
                      ? 'bg-[#6D28D9] text-white shadow-sm'
                      : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-[#3B2D66]/60'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full text-[11px] font-extrabold inline-flex items-center justify-center shrink-0 ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-violet-100 dark:bg-violet-900/50 text-[#6D28D9] dark:text-violet-300'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <i className={`fa-solid ${tab.icon} text-[11px]`} />
                  <span className="truncate">{tab.label}</span>
                  {hasErr && (
                    <span
                      className="w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#251C42] shrink-0"
                      title="มีข้อมูลที่ต้องแก้ไขในแท็บนี้"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Tab Content Section */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
        {/* ================================================================= */}
        {/* TAB 1: ข้อมูลหลักและทะเบียน (basic)                                 */}
        {/* ================================================================= */}
        <div
          role="tabpanel"
          data-tab-panel="basic"
          className={activeTab === 'basic' ? 'space-y-4' : 'hidden'}
        >
          {/* Identity & Expiry */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="bma-label">ประเภทยานพาหนะ *</label>
              <Controller
                name="vehicle_type_id"
                control={control}
                render={({ field }) => (
                  <select
                    value={field.value || ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const prevType = vehicleTypes.find((t) => t.id === field.value);
                      const nextType = vehicleTypes.find((t) => t.id === nextId);
                      field.onChange(nextId);
                      clearErrors('vehicle_type_id');
                      const prevCat = prevType
                        ? prevType.asset_category ?? (prevType.is_vessel ? 'VESSEL' : 'CAR')
                        : null;
                      const nextCat = nextType
                        ? nextType.asset_category ?? (nextType.is_vessel ? 'VESSEL' : 'CAR')
                        : null;
                      if (
                        prevType &&
                        nextType &&
                        (prevCat !== nextCat ||
                          prevType.default_caretaker_position !== nextType.default_caretaker_position)
                      ) {
                        setValue('caretaker_personnel_id', null);
                        setShowAllInOrg(false);
                      }
                    }}
                    className="bma-input"
                  >
                    <option value="">-- กรุณาเลือกประเภทยานพาหนะ --</option>
                    {vehicleTypes.map((vt) => (
                      <option key={vt.id} value={vt.id}>
                        {vt.name_th}
                      </option>
                    ))}
                  </select>
                )}
              />
              {errors.vehicle_type_id && (
                <p className="text-[11px] text-rose-600 mt-1">{errors.vehicle_type_id.message}</p>
              )}
            </div>

            <div>
              <label className="bma-label">วันสิ้นอายุภาษี / ใบอนุญาตล่าสุด (พ.ศ.) *</label>
              <Controller
                name="current_expiry_date"
                control={control}
                render={({ field }) => (
                  <ThaiDatePicker
                    value={field.value || ''}
                    onChange={(iso) => {
                      field.onChange(iso);
                      clearErrors('current_expiry_date');
                    }}
                    showThaiPreview
                    placeholder="วว/ดด/พ.ศ. เช่น 30/09/2569"
                  />
                )}
              />
              {errors.current_expiry_date && (
                <p className="text-[11px] text-rose-600 mt-1">{errors.current_expiry_date.message}</p>
              )}
            </div>
          </div>

          {/* Dynamic Primary Fields: OTHER vs VESSEL vs CAR */}
          {isOther ? (
            <div className="rounded-2xl border border-[#D8C7F7] dark:border-[#4C3985] bg-[#FAF8FF] dark:bg-[#251C42]/70 p-4 space-y-4">
              <p className="text-xs font-extrabold text-[#6D28D9] dark:text-violet-300 flex items-center gap-2">
                <i className={`fa-solid ${selectedType?.icon_name || 'fa-anchor'}`} />
                ข้อมูลเฉพาะ{selectedType?.name_th || 'เสาผูกเรือ / อื่นๆ'} และใบอนุญาต
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="bma-label">ชื่อเสาผูกเรือ / ชื่อทรัพย์สิน *</label>
                  <input
                    {...register('asset_name')}
                    placeholder="เช่น เสาผูกเรือท่าเรือสะพานพุทธ 1"
                    className="bma-input"
                  />
                  {errors.asset_name && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.asset_name.message}</p>
                  )}
                </div>
                <div>
                  <label className="bma-label">เลขที่ใบอนุญาต</label>
                  <input
                    {...register('license_no')}
                    placeholder="เช่น กท.สป.01/2569"
                    className="bma-input"
                  />
                </div>
                <div>
                  <label className="bma-label">วันที่อนุญาต (พ.ศ.) · คำนวณ +1 ปีอัตโนมัติ</label>
                  <Controller
                    name="license_issue_date"
                    control={control}
                    render={({ field }) => (
                      <ThaiDatePicker
                        value={field.value || ''}
                        onChange={(nextIso) => {
                          field.onChange(nextIso);
                          const autoExpiry = addOneYearIso(nextIso);
                          if (autoExpiry) {
                            setValue('current_expiry_date', autoExpiry, { shouldValidate: true });
                          }
                        }}
                        showThaiPreview
                        placeholder="วว/ดด/พ.ศ. เช่น 01/12/2569"
                      />
                    )}
                  />
                </div>
              </div>
            </div>
          ) : isVessel ? (
            <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/50 dark:bg-sky-950/20 p-4 space-y-4">
              <p className="text-xs font-extrabold text-sky-700 dark:text-sky-300 flex items-center gap-2">
                <i className="fa-solid fa-ship" />
                ข้อมูลเฉพาะเรือราชการ
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="bma-label">ชื่อเรือ *</label>
                  <input
                    {...register('vessel_name')}
                    placeholder="เช่น เรือตรวจการณ์เทศกิจ 1"
                    className="bma-input"
                  />
                  {errors.vessel_name && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.vessel_name.message}</p>
                  )}
                </div>
                <div>
                  <label className="bma-label">เลขที่ใบอนุญาตใช้เรือ</label>
                  <input
                    {...register('vessel_license_no')}
                    placeholder="เช่น กท.1234/2569"
                    className="bma-input"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 p-4 space-y-4">
              <p className="text-xs font-extrabold text-[#6D28D9] dark:text-violet-300 flex items-center gap-2">
                <i className="fa-solid fa-car-side" />
                ข้อมูลทะเบียนและข้อมูลหลัก (รถราชการ)
              </p>

              <div>
                <label className="bma-label">ประเภทการใช้รถ (สำหรับแบบ 1 และ แบบ 2) *</label>
                <Controller
                  name="vehicle_usage_type"
                  control={control}
                  render={({ field }) => {
                    const currentVal = field.value || '';
                    return (
                      <div
                        role="radiogroup"
                        aria-label="ประเภทการใช้รถ (สำหรับแบบ 1 และ แบบ 2)"
                        className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                      >
                        <label
                          className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 cursor-pointer transition text-xs ${
                            currentVal === 'POSITION'
                              ? 'border-[#6D28D9] bg-[#F3EEFF] dark:bg-violet-950/50 text-[#5B21B6] dark:text-violet-200 font-bold shadow-sm'
                              : 'border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430] text-slate-700 dark:text-slate-300 hover:border-violet-300'
                          }`}
                        >
                          <input
                            type="radio"
                            name="vehicle_usage_type"
                            value="POSITION"
                            checked={currentVal === 'POSITION'}
                            onChange={() => {
                              field.onChange('POSITION');
                              clearErrors('vehicle_usage_type');
                            }}
                            className="text-[#6D28D9] focus:ring-violet-500"
                          />
                          <span>รถประจำตำแหน่ง (แบบ 1)</span>
                        </label>
                        <label
                          className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 cursor-pointer transition text-xs ${
                            currentVal === 'CENTRAL'
                              ? 'border-[#6D28D9] bg-[#F3EEFF] dark:bg-violet-950/50 text-[#5B21B6] dark:text-violet-200 font-bold shadow-sm'
                              : 'border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430] text-slate-700 dark:text-slate-300 hover:border-violet-300'
                          }`}
                        >
                          <input
                            type="radio"
                            name="vehicle_usage_type"
                            value="CENTRAL"
                            checked={currentVal === 'CENTRAL'}
                            onChange={() => {
                              field.onChange('CENTRAL');
                              clearErrors('vehicle_usage_type');
                            }}
                            className="text-[#6D28D9] focus:ring-violet-500"
                          />
                          <span>ส่วนกลาง/รถรับรอง (แบบ 2)</span>
                        </label>
                      </div>
                    );
                  }}
                />
                {errors.vehicle_usage_type && (
                  <p className="text-[11px] text-rose-600 mt-1">{errors.vehicle_usage_type.message}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="bma-label">หมายเลขทะเบียนรถ *</label>
                  <Controller
                    name="license_plate"
                    control={control}
                    render={({ field }) => (
                      <input
                        value={field.value || ''}
                        onChange={(e) => {
                          field.onChange(e.target.value);
                          clearErrors('license_plate');
                        }}
                        onBlur={(e) => {
                          field.onBlur();
                          const normalized = normalizeThaiLicensePlate(e.target.value);
                          if (normalized !== field.value) {
                            field.onChange(normalized);
                          }
                        }}
                        placeholder="เช่น 1กก-8888, กก-8888, 70-1234"
                        className="bma-input"
                      />
                    )}
                  />
                  {errors.license_plate && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.license_plate.message}</p>
                  )}
                </div>

                <div>
                  <label className="bma-label">จังหวัด *</label>
                  <input
                    {...register('province', {
                      onChange: () => clearErrors('province'),
                    })}
                    list="vehicle-province-options"
                    placeholder={settings.defaultProvince}
                    className="bma-input"
                  />
                  <datalist id="vehicle-province-options">
                    {Array.from(
                      new Set([
                        settings.defaultProvince,
                        'กรุงเทพมหานคร',
                        'นนทบุรี',
                        'ปทุมธานี',
                        'สมุทรปราการ',
                        ...existingProvinces,
                      ])
                    )
                      .sort()
                      .map((prov) => (
                        <option key={prov} value={prov} />
                      ))}
                  </datalist>
                  {errors.province && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.province.message}</p>
                  )}
                </div>

                <div>
                  <label className="bma-label">ยี่ห้อ (Brand) *</label>
                  <Controller
                    name="brand"
                    control={control}
                    render={({ field }) => (
                      <input
                        value={field.value || ''}
                        list="vehicle-brand-options"
                        onChange={(e) => {
                          const val = e.target.value;
                          field.onChange(val);
                          if (containsThaiText(val)) {
                            setError('brand', {
                              type: 'manual',
                              message: 'กรุณากรอก ยี่ห้อ เป็นภาษาอังกฤษ',
                            });
                          } else {
                            clearErrors('brand');
                          }
                        }}
                        onBlur={(e) => {
                          field.onBlur();
                          const val = e.target.value;
                          if (containsThaiText(val)) {
                            setError('brand', {
                              type: 'manual',
                              message: 'กรุณากรอก ยี่ห้อ เป็นภาษาอังกฤษ',
                            });
                          } else if (val.trim()) {
                            field.onChange(normalizeEnglishUpper(val));
                            clearErrors('brand');
                          }
                        }}
                        placeholder="เช่น TOYOTA, ISUZU, HONDA"
                        className="bma-input uppercase"
                      />
                    )}
                  />
                  <datalist id="vehicle-brand-options">
                    {existingBrands.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                  {errors.brand && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.brand.message}</p>
                  )}
                </div>

                <div>
                  <label className="bma-label">รุ่น (Model) *</label>
                  <Controller
                    name="model"
                    control={control}
                    render={({ field }) => (
                      <input
                        value={field.value || ''}
                        list="vehicle-model-options"
                        onChange={(e) => {
                          const val = e.target.value;
                          field.onChange(val);
                          if (containsThaiText(val)) {
                            setError('model', {
                              type: 'manual',
                              message: 'กรุณากรอก รุ่น เป็นภาษาอังกฤษ',
                            });
                          } else {
                            clearErrors('model');
                          }
                        }}
                        onBlur={(e) => {
                          field.onBlur();
                          const val = e.target.value;
                          if (containsThaiText(val)) {
                            setError('model', {
                              type: 'manual',
                              message: 'กรุณากรอก รุ่น เป็นภาษาอังกฤษ',
                            });
                          } else if (val.trim()) {
                            field.onChange(normalizeEnglishUpper(val));
                            clearErrors('model');
                          }
                        }}
                        placeholder="เช่น HILUX REVO, WAVE 125I"
                        className="bma-input uppercase"
                      />
                    )}
                  />
                  <datalist id="vehicle-model-options">
                    {existingModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                  {errors.model && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.model.message}</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Optional 25-digit Asset Code (available for all categories in Tab 1) */}
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430]/60 p-4 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="bma-label mb-0">
                หมายเลขครุภัณฑ์ (ไม่บังคับ · ตัวเลข 25 หลัก)
              </label>
              {assetCodeDigitsCount > 0 && (
                <span
                  className={`text-[11px] font-mono font-bold ${
                    assetCodeDigitsCount === 25
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {assetCodeDigitsCount}/25 หลัก
                </span>
              )}
            </div>
            <Controller
              name="asset_code"
              control={control}
              render={({ field }) => (
                <input
                  value={formatAssetCodeDisplay(field.value)}
                  inputMode="numeric"
                  maxLength={28}
                  onChange={(e) => {
                    const digits = stripAssetCodeDigits(e.target.value);
                    field.onChange(formatAssetCodeDisplay(digits));
                    clearErrors('asset_code');
                  }}
                  onBlur={(e) => {
                    field.onBlur();
                    const val = e.target.value.trim();
                    if (val && !isValidAssetCode(val)) {
                      setError('asset_code', {
                        type: 'manual',
                        message:
                          'หมายเลขครุภัณฑ์ต้องเป็นตัวเลขครบ 25 หลัก (รูปแบบ xxxx-xxxxxxxx-xxxxxxxx-xxxxx)',
                      });
                    } else {
                      clearErrors('asset_code');
                    }
                  }}
                  placeholder="xxxx-xxxxxxxx-xxxxxxxx-xxxxx (เช่น 2569-15100100-05011508-00001)"
                  className="bma-input font-mono"
                />
              )}
            />
            {errors.asset_code && (
              <p className="text-[11px] text-rose-600 mt-1">{errors.asset_code.message}</p>
            )}
          </div>
        </div>

        {/* ================================================================= */}
        {/* TAB 2: รายละเอียดและรูปภาพ (specs)                                  */}
        {/* ================================================================= */}
        <div
          role="tabpanel"
          data-tab-panel="specs"
          className={activeTab === 'specs' ? 'space-y-4' : 'hidden'}
        >
          {/* Technical Specs & Acquisition Date */}
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 p-4 space-y-4">
            <p className="text-xs font-extrabold text-[#6D28D9] dark:text-violet-300 flex items-center gap-2">
              <i className="fa-solid fa-sliders" />
              {isCar ? 'รายละเอียดทางเทคนิคและวันที่ได้มา' : 'ข้อมูลการได้มา'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {isCar && (
                <>
                  <div>
                    <label className="bma-label">ปีที่จดทะเบียน (พ.ศ. / ค.ศ.)</label>
                    <input
                      {...register('model_year')}
                      type="number"
                      placeholder="เช่น 2566"
                      className="bma-input"
                    />
                    {errors.model_year && (
                      <p className="text-[11px] text-rose-600 mt-1">{errors.model_year.message}</p>
                    )}
                  </div>
                  <div>
                    <label className="bma-label">ความจุกระบอกสูบ (CC)</label>
                    <input
                      {...register('engine_cc')}
                      type="number"
                      placeholder="เช่น 2400"
                      className="bma-input"
                    />
                    {errors.engine_cc && (
                      <p className="text-[11px] text-rose-600 mt-1">{errors.engine_cc.message}</p>
                    )}
                  </div>
                  <div>
                    <label className="bma-label">ราคา (บาท)</label>
                    <input
                      {...register('price')}
                      type="number"
                      step="0.01"
                      placeholder="เช่น 850000"
                      className="bma-input"
                    />
                    {errors.price && (
                      <p className="text-[11px] text-rose-600 mt-1">{errors.price.message}</p>
                    )}
                  </div>
                </>
              )}

              <div className={isCar ? '' : 'sm:col-span-2'}>
                <label className="bma-label">วันที่ได้มา (พ.ศ.)</label>
                <Controller
                  name="acquisition_date"
                  control={control}
                  render={({ field }) => (
                    <ThaiDatePicker value={field.value || ''} onChange={field.onChange} />
                  )}
                />
              </div>
            </div>
          </div>

          {/* Vehicle Multi-Photo Upload (Google Drive — Optional) */}
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430]/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <i className="fa-solid fa-camera text-[#6D28D9] dark:text-violet-300" />
                รูปยานพาหนะ (Google Drive — เลือกได้หลายรูป · JPG / PNG สูงสุด 10 MB/รูป · บีบอัดอัตโนมัติ)
              </p>
              {photoUrls.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#F3EEFF] dark:bg-violet-900/50 px-2.5 py-0.5 text-[11px] font-bold text-[#6D28D9] dark:text-violet-200">
                  <i className="fa-solid fa-images text-[10px]" />
                  {photoUrls.length} รูป
                </span>
              )}
            </div>

            {canUploadVehiclePhoto ? (
              <div className="space-y-2.5">
                <input
                  ref={photoInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png"
                  disabled={isUploadingPhotos || submitting}
                  onChange={(e) => {
                    const files = e.target.files;
                    void handlePhotoFilesSelected(files);
                    e.target.value = '';
                  }}
                  className="bma-input text-xs file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-[#6D28D9] file:text-white file:text-xs file:font-bold disabled:opacity-60"
                />

                {photoUploadProgress && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="rounded-xl bg-[#F3EEFF] dark:bg-violet-950/50 border border-[#D8C7F7] dark:border-violet-700/70 px-3.5 py-2.5 text-xs text-[#5B21B6] dark:text-violet-200 flex items-center gap-2.5"
                  >
                    <i className="fa-solid fa-spinner fa-spin shrink-0" />
                    <span className="truncate font-semibold">
                      กำลังบีบอัดและอัปโหลดรูปที่ {photoUploadProgress.current}/{photoUploadProgress.total}... (
                      {photoUploadProgress.fileName})
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <i className="fa-solid fa-circle-info mr-1.5" />
                ยังไม่ได้ตั้งค่าลิงก์ GAS Web App และโฟลเดอร์เก็บรูปยานพาหนะ (<code>vehicle_photo_folder_id</code>) ในแท็บ{' '}
                <strong>ตั้งค่าระบบ → Google Drive Bridge</strong> (สามารถบันทึกข้อมูลได้โดยไม่ต้องอัปโหลดรูปภาพ)
              </div>
            )}

            {/* Thumbnail Grid of existing + newly uploaded photos (works even if Drive Bridge is not configured) */}
            {photoUrls.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 pt-1">
                {photoUrls.map((url, idx) => {
                  const isPrimary = idx === 0;
                  const thumbUrl = getDrivePhotoThumbUrl(url, 800);
                  const fallbackDisplayUrl = getDrivePhotoDisplayUrl(url, 800);
                  return (
                    <div
                      key={`${url}-${idx}`}
                      className={`group rounded-xl border overflow-hidden bg-[#FAF8FF] dark:bg-[#251C42] flex flex-col ${
                        isPrimary
                          ? 'border-[#6D28D9] ring-1 ring-[#6D28D9]/30 dark:border-violet-400'
                          : 'border-[#E4DCF5] dark:border-[#3B2D66]'
                      }`}
                    >
                      <div className="relative aspect-[4/3] bg-white dark:bg-[#1B1430] overflow-hidden">
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="เปิดรูปเต็มใน Google Drive"
                          className="block w-full h-full"
                        >
                          <img
                            src={thumbUrl}
                            alt={`รูปยานพาหนะที่ ${idx + 1}`}
                            loading="lazy"
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (img.dataset.fb) return;
                              img.dataset.fb = '1';
                              if (fallbackDisplayUrl && fallbackDisplayUrl !== thumbUrl) {
                                img.src = fallbackDisplayUrl;
                              }
                            }}
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                        </a>
                        {isPrimary && (
                          <span className="absolute top-1.5 left-1.5 rounded-md bg-[#6D28D9]/90 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
                            รูปหลัก
                          </span>
                        )}
                      </div>

                      <div className="p-2 flex items-center justify-between gap-1.5 text-[11px]">
                        {isPrimary ? (
                          <span className="text-slate-500 dark:text-slate-400 font-semibold truncate">
                            <i className="fa-solid fa-star text-amber-500 mr-1" />
                            รูปหลัก
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isUploadingPhotos || submitting}
                            onClick={() => handleSetPrimaryPhoto(idx)}
                            className="text-[#6D28D9] dark:text-violet-300 hover:underline font-bold truncate disabled:opacity-50"
                          >
                            ตั้งเป็นรูปหลัก
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isUploadingPhotos || submitting}
                          onClick={() => handleRemovePhoto(idx)}
                          aria-label={`ลบรูปที่ ${idx + 1}`}
                          className="text-rose-600 dark:text-rose-400 hover:underline font-bold shrink-0 disabled:opacity-50"
                        >
                          <i className="fa-solid fa-trash-can mr-1" />
                          ลบ
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* VESSEL License File Upload */}
          {isVessel && (
            <div className="rounded-2xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/50 dark:bg-sky-950/20 p-4 space-y-2">
              <label className="bma-label">
                แนบไฟล์ใบอนุญาตใช้เรือ (PDF / JPG / PNG สูงสุด {maxFileMb} MB)
              </label>
              {canUploadVesselFile ? (
                <div className="space-y-1.5">
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      if (f) {
                        const check = validateAttachmentFile(f, maxFileMb);
                        if (!check.valid) {
                          setFormError(check.error || 'ไฟล์ไม่ถูกต้อง');
                          e.target.value = '';
                          setVesselFile(null);
                          return;
                        }
                      }
                      setVesselFile(f);
                    }}
                    className="bma-input text-xs file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-[#6D28D9] file:text-white file:text-xs file:font-bold"
                  />
                  {editingVehicle?.latest_file_url && !vesselFile && (
                    <a
                      href={editingVehicle.latest_file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 dark:text-sky-400 hover:underline"
                    >
                      <i className="fa-solid fa-paperclip" />
                      ดูไฟล์ใบอนุญาตเดิมที่แนบไว้
                    </a>
                  )}
                </div>
              ) : (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <i className="fa-solid fa-circle-info mr-1.5" />
                  ยังไม่ได้ตั้งค่าลิงก์ Google Apps Script Web App (<code>/exec</code>) และโฟลเดอร์ใบอนุญาตเรือในแท็บ{' '}
                  <strong>ตั้งค่าระบบ → Google Drive Bridge</strong> (สามารถบันทึกข้อมูลเรือได้โดยไม่ต้องแนบไฟล์)
                </div>
              )}
            </div>
          )}

          {/* OTHER License Document Upload + Linked Vessels Repeater */}
          {isOther && (
            <div className="rounded-2xl border border-[#D8C7F7] dark:border-[#4C3985] bg-[#FAF8FF] dark:bg-[#251C42]/70 p-4 space-y-4">
              {/* Document Upload targeting activity_folder_id */}
              <div className="space-y-2">
                <label className="bma-label">
                  แนบไฟล์หลักฐานใบอนุญาต (PDF / JPG / PNG สูงสุด {maxFileMb} MB)
                </label>
                {canUploadOtherDocFile ? (
                  <div className="space-y-2">
                    <input
                      ref={licenseDocInputRef}
                      type="file"
                      accept="application/pdf,image/jpeg,image/png"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        if (f) {
                          const check = validateAttachmentFile(f, maxFileMb);
                          if (!check.valid) {
                            setFormError(check.error || 'ไฟล์ไม่ถูกต้อง');
                            e.target.value = '';
                            setLicenseDocFile(null);
                            return;
                          }
                        }
                        setLicenseDocFile(f);
                      }}
                      className="bma-input text-xs file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-[#6D28D9] file:text-white file:text-xs file:font-bold"
                    />
                    {licenseDocFile && (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] px-3 py-2 text-xs">
                        <span className="font-semibold text-[#6D28D9] dark:text-violet-300 truncate">
                          <i className="fa-solid fa-file-arrow-up mr-1.5" />
                          ไฟล์ใหม่ที่เลือก: {licenseDocFile.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setLicenseDocFile(null);
                            if (licenseDocInputRef.current) licenseDocInputRef.current.value = '';
                          }}
                          className="text-rose-600 dark:text-rose-400 hover:underline font-bold shrink-0"
                        >
                          <i className="fa-solid fa-xmark mr-1" />
                          นำออก
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                    <i className="fa-solid fa-circle-info mr-1.5" />
                    ยังไม่ได้ตั้งค่าลิงก์ GAS Web App และโฟลเดอร์เก็บไฟล์หลักฐานต่อภาษี / ซ่อมบำรุง (<code>activity_folder_id</code>) ในแท็บ{' '}
                    <strong>ตั้งค่าระบบ → Google Drive Bridge</strong> (สามารถบันทึกข้อมูลได้โดยยังไม่แนบไฟล์)
                  </div>
                )}
                {existingLicenseDocUrl && !licenseDocFile && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] px-3 py-2 text-xs">
                    <a
                      href={existingLicenseDocUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-bold text-[#6D28D9] dark:text-violet-300 hover:underline"
                    >
                      <i className="fa-solid fa-paperclip" />
                      เปิดดูไฟล์ใบอนุญาตเดิมที่แนบไว้
                    </a>
                    <button
                      type="button"
                      onClick={() => setExistingLicenseDocUrl(null)}
                      className="text-rose-600 dark:text-rose-400 hover:underline font-bold shrink-0"
                    >
                      <i className="fa-solid fa-trash-can mr-1" />
                      ลบไฟล์แนบ
                    </button>
                  </div>
                )}
              </div>

              {/* Linked Vessels Repeater */}
              <div className="pt-3 border-t border-[#E4DCF5] dark:border-[#3B2D66] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                    <i className="fa-solid fa-ship text-[#6D28D9] dark:text-violet-300" />
                    รายการเรือที่ผูก — เพิ่มได้หลายรายการ ({linkedVessels.length} ลำ)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLinkedVessels((prev) => [...prev, createEmptyLinkedVessel(prev.length)])
                    }
                    className="bma-btn-outline text-xs py-1 px-2.5 border-violet-400/50 text-[#6D28D9] dark:text-violet-300"
                  >
                    <i className="fa-solid fa-plus" />
                    <span>เพิ่มเรือที่ผูก</span>
                  </button>
                </div>

                {linkedVessels.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-3 rounded-xl border border-dashed border-[#D8C7F7] dark:border-[#4C3985]">
                    ยังไม่มีเรือที่ผูก — กดปุ่ม &ldquo;เพิ่มเรือที่ผูก&rdquo; เพื่อเลือกเรือจากระบบหรือกรอกชื่อเรือเอง
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {linkedVessels.map((row, idx) => (
                      <div
                        key={row.key}
                        className="rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-[#F3EEFF] dark:bg-violet-900/50 text-[#6D28D9] dark:text-violet-300 text-[11px] font-extrabold inline-flex items-center justify-center">
                              {idx + 1}
                            </span>
                            <div className="inline-flex rounded-lg bg-[#FAF8FF] dark:bg-[#251C42] p-0.5 border border-[#E4DCF5] dark:border-[#3B2D66] text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setLinkedVessels((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, mode: 'system' } : item
                                    )
                                  )
                                }
                                className={`px-2 py-0.5 rounded-md font-bold transition ${
                                  row.mode === 'system'
                                    ? 'bg-[#6D28D9] text-white'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                เลือกเรือในระบบ
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setLinkedVessels((prev) =>
                                    prev.map((item, i) =>
                                      i === idx ? { ...item, mode: 'manual', vessel_vehicle_id: '' } : item
                                    )
                                  )
                                }
                                className={`px-2 py-0.5 rounded-md font-bold transition ${
                                  row.mode === 'manual'
                                    ? 'bg-[#6D28D9] text-white'
                                    : 'text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                กรอกชื่อเรือเอง
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setLinkedVessels((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`ลบเรือที่ผูกแถวที่ ${idx + 1}`}
                            className="w-7 h-7 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center text-xs"
                          >
                            <i className="fa-solid fa-trash-can" />
                          </button>
                        </div>

                        {row.mode === 'system' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <select
                              aria-label={`เลือกเรือในระบบแถวที่ ${idx + 1}`}
                              value={row.vessel_vehicle_id}
                              onChange={(e) =>
                                setLinkedVessels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, vessel_vehicle_id: e.target.value } : item
                                  )
                                )
                              }
                              className="bma-input text-xs"
                            >
                              <option value="">-- เลือกเรือราชการในระบบ --</option>
                              {row.vessel_vehicle_id &&
                                !systemVesselOptions.some((v) => v.id === row.vessel_vehicle_id) && (
                                  <option value={row.vessel_vehicle_id}>
                                    {row.fallbackLabel || row.vessel_vehicle_id}
                                  </option>
                                )}
                              {systemVesselOptions.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.vessel_name || v.vehicle_label}
                                  {v.vessel_license_no ? ` (${v.vessel_license_no})` : ''}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={row.note}
                              onChange={(e) =>
                                setLinkedVessels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, note: e.target.value } : item
                                  )
                                )
                              }
                              placeholder="หมายเหตุ (ถ้ามี เช่น จอดประจำฝั่งเหนือ)"
                              className="bma-input text-xs"
                            />
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <input
                              type="text"
                              value={row.vessel_name_manual}
                              onChange={(e) =>
                                setLinkedVessels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, vessel_name_manual: e.target.value } : item
                                  )
                                )
                              }
                              placeholder="ชื่อเรือ *"
                              className="bma-input text-xs"
                            />
                            <input
                              type="text"
                              value={row.vessel_license_no_manual}
                              onChange={(e) =>
                                setLinkedVessels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, vessel_license_no_manual: e.target.value }
                                      : item
                                  )
                                )
                              }
                              placeholder="เลขที่ใบอนุญาตเรือ"
                              className="bma-input text-xs"
                            />
                            <input
                              type="text"
                              value={row.note}
                              onChange={(e) =>
                                setLinkedVessels((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, note: e.target.value } : item
                                  )
                                )
                              }
                              placeholder="หมายเหตุ (ถ้ามี)"
                              className="bma-input text-xs"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ================================================================= */}
        {/* TAB 3: สังกัด ผู้ดูแล และสถานะ (org_status)                          */}
        {/* ================================================================= */}
        <div
          role="tabpanel"
          data-tab-panel="org_status"
          className={activeTab === 'org_status' ? 'space-y-4' : 'hidden'}
        >
          {/* Organization Hierarchy & Smart Caretaker */}
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-2">
                <i className="fa-solid fa-sitemap text-[#6D28D9] dark:text-violet-300" />
                สังกัดหน่วยงาน และผู้ดูแลยานพาหนะ (Portal SSO Directory)
              </p>
              {loadingOrgUnits && <span className="text-[11px] text-slate-400">กำลังโหลดโครงสร้างหน่วยงาน...</span>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="bma-label">
                  สำนักงาน / กอง (Lv2)
                  {isOfficeLocked && <i className="fa-solid fa-lock text-[10px] ml-1.5 text-amber-500" title="ล็อกตามขอบเขตสิทธิ์" />}
                </label>
                <Controller
                  name="office_id"
                  control={control}
                  render={({ field }) => {
                    const val = field.value || '';
                    const missingSelected = Boolean(val && !offices.some((o) => o.id === val));
                    return (
                      <select
                        aria-label="สำนักงาน (Lv2)"
                        value={val}
                        disabled={isOfficeLocked}
                        onChange={(e) => {
                          field.onChange(e.target.value);
                          setValue('department_id', '');
                          setValue('division_id', '');
                          setValue('caretaker_personnel_id', null);
                        }}
                        className="bma-input"
                      >
                        {!isOfficeLocked && <option value="">-- เลือกสำนักงาน --</option>}
                        {missingSelected && (
                          <option value={val}>
                            {editingVehicle?.office_id === val
                              ? editingVehicle.office_name || val
                              : user?.admin_scope?.org_unit_name || val}
                          </option>
                        )}
                        {offices.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name_th}
                          </option>
                        ))}
                      </select>
                    );
                  }}
                />
              </div>

              <div>
                <label className="bma-label">
                  ฝ่าย / ส่วน (Lv3)
                  {isDeptLocked && <i className="fa-solid fa-lock text-[10px] ml-1.5 text-amber-500" title="ล็อกตามขอบเขตสิทธิ์" />}
                </label>
                <Controller
                  name="department_id"
                  control={control}
                  render={({ field }) => {
                    const val = field.value || '';
                    const missingSelected = Boolean(val && !departments.some((d) => d.id === val));
                    return (
                      <select
                        aria-label="ฝ่าย / ส่วน (Lv3)"
                        value={val}
                        disabled={isDeptLocked}
                        onChange={(e) => {
                          const nextDeptId = e.target.value;
                          field.onChange(nextDeptId);
                          if (nextDeptId && !watchedOfficeId) {
                            const deptNode = orgUnits.find((u) => u.id === nextDeptId);
                            if (deptNode?.parent_id) {
                              setValue('office_id', deptNode.parent_id);
                            }
                          }
                          setValue('division_id', '');
                          setValue('caretaker_personnel_id', null);
                        }}
                        className="bma-input"
                      >
                        {!isDeptLocked && <option value="">-- เลือกฝ่าย / ส่วน --</option>}
                        {missingSelected && (
                          <option value={val}>
                            {editingVehicle?.department_id === val
                              ? editingVehicle.department_name || val
                              : user?.admin_scope?.org_unit_name || val}
                          </option>
                        )}
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name_th}
                          </option>
                        ))}
                      </select>
                    );
                  }}
                />
              </div>

              <div>
                <label className="bma-label">กลุ่มงาน (Lv4 - ถ้ามี)</label>
                <Controller
                  name="division_id"
                  control={control}
                  render={({ field }) => {
                    const val = field.value || '';
                    const missingSelected = Boolean(val && !divisions.some((div) => div.id === val));
                    return (
                      <select
                        aria-label="กลุ่มงาน (Lv4 - ถ้ามี)"
                        value={val}
                        onChange={(e) => field.onChange(e.target.value)}
                        className="bma-input"
                        disabled={divisions.length === 0 && !missingSelected}
                      >
                        <option value="">-- ไม่ระบุ --</option>
                        {missingSelected && (
                          <option value={val}>
                            {editingVehicle?.division_id === val
                              ? editingVehicle.division_name || val
                              : val}
                          </option>
                        )}
                        {divisions.map((div) => (
                          <option key={div.id} value={div.id}>
                            {div.name_th}
                          </option>
                        ))}
                      </select>
                    );
                  }}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#E4DCF5] dark:border-[#3B2D66] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  className={`inline-flex items-center gap-2.5 select-none ${
                    canSelectCaretaker ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={useCaretaker}
                    disabled={!canSelectCaretaker}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setUseCaretaker(checked);
                      if (!checked) {
                        setValue('caretaker_personnel_id', null);
                        setShowAllInOrg(false);
                        clearErrors('caretaker_personnel_id');
                      }
                    }}
                    className="rounded border-violet-300 text-[#6D28D9] focus:ring-violet-500 w-4 h-4"
                  />
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    ระบุตัวบุคคลผู้ดูแลยานพาหนะ (Smart Caretaker Filter)
                  </span>
                </label>

                {!canSelectCaretaker && (
                  <span className="text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                    กรุณาเลือก ฝ่าย / ส่วน (Lv3) ก่อนระบุผู้ดูแล
                  </span>
                )}
              </div>

              {useCaretaker && canSelectCaretaker && (
                <Controller
                  name="caretaker_personnel_id"
                  control={control}
                  render={({ field }) => (
                    <SmartCaretakerCombobox
                      personnel={caretakerCandidates}
                      value={field.value ?? null}
                      onChange={(val) => {
                        field.onChange(val);
                        clearErrors('caretaker_personnel_id');
                      }}
                      officeId={caretakerQueryOfficeId}
                      departmentId={caretakerQueryDeptId}
                      defaultPosition={selectedType?.default_caretaker_position}
                      showAllInOrg={showAllInOrg}
                      onToggleShowAll={setShowAllInOrg}
                      loading={loadingPersonnel}
                      errorMessage={caretakerError instanceof Error ? caretakerError.message : null}
                      onRetry={() => void refetchCaretakers()}
                      fallbackLabel={editingCaretakerFallback}
                      selectedOrgName={selectedOrgLabel}
                    />
                  )}
                />
              )}
              {errors.caretaker_personnel_id && (
                <p className="text-[11px] text-rose-600 mt-1">{errors.caretaker_personnel_id.message}</p>
              )}
            </div>
          </div>

          {/* Operational Status (4 Modes) + Live Computed 8-Status Preview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="bma-label">สถานะการปฏิบัติงานของยานพาหนะ</label>
              <Controller
                name="status_code"
                control={control}
                render={({ field }) => (
                  <select
                    aria-label="สถานะยานพาหนะ"
                    value={field.value}
                    onChange={(e) => {
                      field.onChange(e.target.value as BaseOperationalStatus);
                      clearErrors('status_code');
                    }}
                    disabled={allowedOperationalOptions.length <= 1}
                    className="bma-input"
                  >
                    {allowedOperationalOptions.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.labelTh}
                      </option>
                    ))}
                  </select>
                )}
              />

              <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-300 font-semibold">
                  สถานะจริงที่ระบบคำนวณได้ (แจ้งเตือนล่วงหน้า {warningDays} วัน):
                </span>
                <VehicleStatusBadge status={effectivePreviewStatus} />
              </div>

              {isStatusTerminalLocked && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">
                  <i className="fa-solid fa-lock mr-1" />
                  สถานะสิ้นสุด — การคืนสถานะกลับเป็นปกติสงวนสิทธิ์เฉพาะ SuperAdmin
                </p>
              )}
            </div>

            {watchedStatus === 'DISPOSED' ? (
              <div>
                <label className="bma-label text-rose-600 dark:text-rose-400">วันที่จำหน่าย (พ.ศ.) *</label>
                <Controller
                  name="disposal_date"
                  control={control}
                  render={({ field }) => (
                    <ThaiDatePicker
                      value={field.value || ''}
                      onChange={(iso) => {
                        field.onChange(iso);
                        clearErrors('disposal_date');
                      }}
                      showThaiPreview
                    />
                  )}
                />
                {errors.disposal_date && (
                  <p className="text-[11px] text-rose-600 mt-1">{errors.disposal_date.message}</p>
                )}
              </div>
            ) : (
              <div className="rounded-xl bg-[#F3EEFF] dark:bg-violet-950/25 border border-[#E4DCF5] dark:border-violet-800/60 p-3 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed self-start">
                <p className="font-bold text-[#6D28D9] dark:text-violet-300 mb-1">
                  <i className="fa-solid fa-circle-info mr-1" />
                  ความเชื่อมโยงของสถานะยานพาหนะ
                </p>
                <p>
                  {OPERATIONAL_STATUS_OPTIONS.find((o) => o.code === watchedStatus)?.hint} ·{' '}
                  <strong>{VEHICLE_STATUS_MAP[effectivePreviewStatus].labelTh}</strong> จะถูกนำไปใช้นับยอด KPI
                  ทั้ง 9 การ์ด คิวติดตามด่วน กระดิ่งแจ้งเตือน และเงื่อนไขการต่ออายุภาษีอัตโนมัติ
                </p>
              </div>
            )}
          </div>

          <div>
            <label className="bma-label">หมายเหตุเพิ่มเติม</label>
            <textarea
              {...register('remarks')}
              rows={2}
              placeholder="บันทึกข้อมูลเพิ่มเติม เช่น หมายเลขเครื่องยนต์ หมายเลขตัวถัง หรือรายละเอียดการใช้งาน..."
              className="bma-input"
            />
          </div>
        </div>
        </div>
      </form>
    </ResponsiveModal>
  );
}
