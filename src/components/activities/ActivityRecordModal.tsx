import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { ThaiDatePicker, focusInvalidThaiDateInput } from '@/components/common/ThaiDatePicker';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import { VehiclePickerModal } from '@/components/activities/VehiclePickerModal';
import { vehicleService } from '@/services/vehicleService';
import {
  clampMaxFileMb,
  driveBridgeService,
  extractGoogleDriveId,
  isValidGasExecUrl,
  validateAttachmentFile,
} from '@/services/driveBridgeService';
import { QUERY_KEYS } from '@/lib/queryClient';
import {
  ACTIVITY_TYPE_LIST,
  ACTIVITY_TYPE_MAP,
  getEligibleVehiclesForActivity,
} from '@/lib/vehicleStatus';
import { getTodayIsoBangkok } from '@/lib/thaiDate';
import { useAuthStore, isVehicleSuperAdmin } from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import type {
  ActivityTypeCode,
  RepairLineItem,
  VehicleEnrichedRow,
  VehicleTypeRow,
} from '@/types/vehicle.types';

interface RepairItemDraft {
  key: string;
  description: string;
  amount: string;
}

function createEmptyRepairItem(idx: number): RepairItemDraft {
  return {
    key: `ri-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    description: '',
    amount: '',
  };
}

function formatBaht(amount: number): string {
  return amount.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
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
  const lastDayOfMonth = new Date(Date.UTC(nextYear, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfMonth);
  return `${nextYear}-${String(month).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export interface ActivityRecordModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: VehicleEnrichedRow[];
  vehicleTypes: VehicleTypeRow[];
  preselectedVehicleId?: string | null;
}

export function ActivityRecordModal({
  open,
  onClose,
  vehicles,
  vehicleTypes,
  preselectedVehicleId,
}: ActivityRecordModalProps) {
  const qc = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);

  const [activityType, setActivityType] = useState<ActivityTypeCode>('TAX_RENEWAL');
  const [isMultiMode, setIsMultiMode] = useState(false);
  const [includeNormalForTax, setIncludeNormalForTax] = useState(false);
  const [selectedVehicleIds, setSelectedVehicleIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [documentNo, setDocumentNo] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [location, setLocation] = useState('');
  const [details, setDetails] = useState('');
  const [odometerKm, setOdometerKm] = useState('');
  const [repairItems, setRepairItems] = useState<RepairItemDraft[]>([]);
  const [remarks, setRemarks] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { data: settings = [] } = useQuery({
    queryKey: QUERY_KEYS.settings,
    queryFn: vehicleService.listSettings,
    enabled: open,
  });

  const settingsMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of settings) map[s.key] = s.value;
    return map;
  }, [settings]);

  const maxFileMb = clampMaxFileMb(settingsMap.max_file_mb, 10);
  const driveBridgeUrl = (settingsMap.gas_drive_bridge_url || '').trim();
  const activityFolderId = (settingsMap.activity_folder_id || '').trim();
  const canUploadFile = Boolean(
    isValidGasExecUrl(driveBridgeUrl) && extractGoogleDriveId(activityFolderId)
  );

  const availableActivityTypes = useMemo(
    () => ACTIVITY_TYPE_LIST.filter((item) => !item.superAdminOnly || isSuper),
    [isSuper]
  );

  const wasOpenRef = useRef(false);
  const autoFilledDocNoRef = useRef<string | null>(null);

  // Reset form state ONLY when modal transitions from closed -> open
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      autoFilledDocNoRef.current = null;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const todayIso = getTodayIsoBangkok();
    setFormError(null);
    setDocumentNo('');
    autoFilledDocNoRef.current = null;
    setStartDate(todayIso);
    setExpiryDate('');
    setLocation('');
    setDetails('');
    setOdometerKm('');
    setRepairItems([createEmptyRepairItem(0)]);
    setRemarks('');
    setFile(null);
    setIsMultiMode(false);

    if (preselectedVehicleId) {
      const target = vehicles.find((v) => v.id === preselectedVehicleId);
      if (target) {
        const st = target.computed_status_code || target.status_code;
        if (st === 'DISPOSED') {
          if (isSuper) {
            setActivityType('RESTORE_NORMAL');
            setSelectedVehicleIds([preselectedVehicleId]);
          } else {
            setActivityType('TAX_RENEWAL');
            setIncludeNormalForTax(false);
            setSelectedVehicleIds([]);
            setFormError(
              `ยานพาหนะ ${target.vehicle_label} อยู่ในสถานะ "จำหน่าย" แล้ว เฉพาะผู้ดูแลระบบสูงสุด (SuperAdmin) เท่านั้นที่สามารถคืนสถานะได้`
            );
          }
          return;
        }
        if (st === 'DECOMMISSIONED') {
          setActivityType(isSuper ? 'RESTORE_NORMAL' : 'DISPOSE');
        } else if (st === 'MAINTENANCE') {
          setActivityType('MAINTENANCE_COMPLETE');
        } else {
          setActivityType('TAX_RENEWAL');
          setIncludeNormalForTax(st === 'NORMAL');
          if (target.asset_category === 'OTHER') {
            if (target.license_no) {
              setDocumentNo(target.license_no);
              autoFilledDocNoRef.current = target.license_no;
            }
            const autoExpiry = addOneYearIso(todayIso);
            if (autoExpiry) setExpiryDate(autoExpiry);
          }
        }
        setSelectedVehicleIds([preselectedVehicleId]);
        return;
      }
    }

    setActivityType('TAX_RENEWAL');
    setIncludeNormalForTax(false);
    setSelectedVehicleIds([]);
  }, [open, preselectedVehicleId, vehicles, isSuper]);

  const eligibleVehicles = useMemo(
    () =>
      getEligibleVehiclesForActivity(vehicles, activityType, {
        includeNormalForTaxRenewal: includeNormalForTax,
      }),
    [vehicles, activityType, includeNormalForTax]
  );

  const selectedVehicles = useMemo(
    () =>
      selectedVehicleIds
        .map((id) => vehicles.find((v) => v.id === id))
        .filter((v): v is VehicleEnrichedRow => Boolean(v)),
    [selectedVehicleIds, vehicles]
  );

  const hasVesselSelected = useMemo(
    () => selectedVehicles.some((v) => v.is_vessel || v.asset_category === 'VESSEL'),
    [selectedVehicles]
  );

  const hasOtherSelected = useMemo(
    () => selectedVehicles.some((v) => v.asset_category === 'OTHER'),
    [selectedVehicles]
  );

  const applyOtherSelectionDefaults = (nextIds: string[], targetActivityType: ActivityTypeCode) => {
    if (targetActivityType !== 'TAX_RENEWAL') return;
    const pickedOthers = nextIds
      .map((id) => vehicles.find((v) => v.id === id))
      .filter((v): v is VehicleEnrichedRow => Boolean(v && v.asset_category === 'OTHER'));
    if (pickedOthers.length === 0) return;

    const leadOther = pickedOthers[0];
    const canReplaceDocNo =
      !documentNo.trim() ||
      (autoFilledDocNoRef.current !== null && documentNo === autoFilledDocNoRef.current);
    if (leadOther.license_no && canReplaceDocNo) {
      setDocumentNo(leadOther.license_no);
      autoFilledDocNoRef.current = leadOther.license_no;
    }
    if (startDate && !expiryDate) {
      const autoExpiry = addOneYearIso(startDate);
      if (autoExpiry) setExpiryDate(autoExpiry);
    }
  };

  const handleChangeActivityType = (nextType: ActivityTypeCode) => {
    setActivityType(nextType);
    setFormError(null);
    // Prune any previously selected vehicles that aren't eligible for the new activity type
    const nextEligible = new Set(
      getEligibleVehiclesForActivity(vehicles, nextType, {
        includeNormalForTaxRenewal: includeNormalForTax,
      }).map((v) => v.id)
    );
    const prunedIds = selectedVehicleIds.filter((id) => nextEligible.has(id));
    setSelectedVehicleIds(prunedIds);
    applyOtherSelectionDefaults(prunedIds, nextType);
  };

  const isMaintenanceActivity =
    activityType === 'MAINTENANCE_SEND' || activityType === 'MAINTENANCE_COMPLETE';

  const repairItemsTotal = useMemo(() => {
    return repairItems.reduce((sum, item) => {
      const val = Number(item.amount);
      return Number.isFinite(val) && val > 0 ? sum + val : sum;
    }, 0);
  }, [repairItems]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (focusInvalidThaiDateInput(document.getElementById('activity-record-form'))) {
      setFormError('กรุณาตรวจสอบรูปแบบวันที่ พ.ศ. ให้ถูกต้อง');
      return;
    }

    if (selectedVehicleIds.length === 0) {
      setFormError('กรุณาเลือกยานพาหนะอย่างน้อย 1 รายการ');
      return;
    }

    if (activityType === 'TAX_RENEWAL') {
      if (!expiryDate) {
        setFormError('กรุณาระบุวันสิ้นอายุใหม่สำหรับการต่ออายุภาษี / ใบอนุญาต');
        return;
      }
      if (startDate && expiryDate <= startDate) {
        setFormError('วันสิ้นอายุใหม่ต้องมากกว่าวันที่ดำเนินการ');
        return;
      }
      if (hasVesselSelected && !documentNo.trim()) {
        setFormError('กรุณาระบุเลขที่ใบอนุญาตเรือ (บังคับสำหรับรายการที่มีเรือ)');
        return;
      }
      if (hasVesselSelected && canUploadFile && !file) {
        setFormError('กรุณาแนบไฟล์หลักฐานใบอนุญาตเรือ (PDF / JPG / PNG)');
        return;
      }
    }

    let parsedOdometer: number | null = null;
    let cleanedRepairItems: RepairLineItem[] = [];
    let computedRepairCost: number | null = null;

    if (isMaintenanceActivity) {
      if (odometerKm.trim()) {
        const n = Number(odometerKm.trim());
        if (!Number.isInteger(n) || n < 0) {
          setFormError('เลขระยะทางเมื่อเข้าซ่อม (กม.) ต้องเป็นจำนวนเต็มที่ไม่ติดลบ');
          return;
        }
        parsedOdometer = n;
      }

      for (let i = 0; i < repairItems.length; i++) {
        const row = repairItems[i];
        const desc = row.description.trim();
        const rawAmt = row.amount.trim();
        if (!desc && !rawAmt) continue;
        const amt = rawAmt ? Number(rawAmt) : 0;
        if (!Number.isFinite(amt) || amt < 0) {
          setFormError(`รายการซ่อมแถวที่ ${i + 1}: ราคาต้องเป็นตัวเลขที่ไม่ติดลบ`);
          return;
        }
        if (!desc) {
          setFormError(`รายการซ่อมแถวที่ ${i + 1}: กรุณาระบุรายละเอียดรายการซ่อม`);
          return;
        }
        cleanedRepairItems.push({
          description: desc,
          amount: Math.round(amt * 100) / 100,
        });
      }

      if (cleanedRepairItems.length > 0) {
        computedRepairCost =
          Math.round(cleanedRepairItems.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
      }
    }

    setSubmitting(true);
    try {
      let fileUrl: string | null = null;
      let fileName: string | null = null;

      if (file) {
        const leadVehicle = selectedVehicles[0];
        const resolveVehiclePrimaryId = (v?: VehicleEnrichedRow): string => {
          if (!v) return 'VEHICLE';
          if (v.asset_category === 'OTHER') {
            const renewedDoc = activityType === 'TAX_RENEWAL' ? documentNo.trim() : '';
            return v.asset_name?.trim() || renewedDoc || v.license_no?.trim() || v.vehicle_code || 'เสาผูกเรือ';
          }
          if (v.is_vessel || v.asset_category === 'VESSEL') {
            const renewedDoc = activityType === 'TAX_RENEWAL' ? documentNo.trim() : '';
            return renewedDoc || v.vessel_license_no?.trim() || v.vessel_name?.trim() || v.vehicle_code;
          }
          return v.license_plate?.trim() || v.vehicle_code;
        };
        const leadIdLabel = resolveVehiclePrimaryId(leadVehicle);
        const level1FolderLabel =
          selectedVehicles.length > 1
            ? `กลุ่ม_${leadIdLabel}_รวม_${selectedVehicles.length}_คัน`
            : leadIdLabel;

        const uploadRes = await driveBridgeService.uploadFile({
          bridgeUrl: driveBridgeUrl,
          folderIdOrUrl: activityFolderId,
          vehicleCode:
            selectedVehicles.length > 1
              ? `BATCH-${leadVehicle?.vehicle_code || 'MULTI'}`
              : leadVehicle?.vehicle_code || 'VEHICLE',
          vehicleLabel:
            selectedVehicles.length > 1
              ? `${selectedVehicles.length}-vehicles`
              : leadVehicle?.vehicle_label || 'activity',
          level1FolderLabel,
          // Layer 2 uses recording/issue date (`DD-MM-BBBB` Asia/Bangkok)
          recordDate: hasOtherSelected ? startDate || getTodayIsoBangkok() : undefined,
          existingFolderId: null,
          targetType: 'activity',
          file,
          maxFileMb,
        });
        fileUrl = uploadRes.url;
        fileName = uploadRes.fileName;
      }

      const result = await vehicleService.recordActivity({
        vehicle_ids: selectedVehicleIds,
        activity_type: activityType,
        document_no: documentNo.trim() || null,
        start_date: startDate || null,
        expiry_date: activityType === 'TAX_RENEWAL' ? expiryDate || null : null,
        location: isMaintenanceActivity ? location.trim() || null : null,
        details: details.trim() || null,
        file_url: fileUrl,
        file_name: fileName,
        license_issue_date:
          activityType === 'TAX_RENEWAL' && hasOtherSelected ? startDate || null : null,
        odometer_km: isMaintenanceActivity ? parsedOdometer : null,
        repair_items: isMaintenanceActivity ? cleanedRepairItems : [],
        repair_cost: isMaintenanceActivity ? computedRepairCost : null,
        remarks: isMaintenanceActivity ? remarks.trim() || null : null,
      });

      showToast(result.message || `บันทึกรายการสำเร็จ ${result.updated_count} รายการ`, 'success');
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.vehicles }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.activitiesAll }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.schemaHealth }),
      ]);
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกรายการได้');
    } finally {
      setSubmitting(false);
    }
  };

  const activeMeta = ACTIVITY_TYPE_MAP[activityType];

  return (
    <>
      <ResponsiveModal
        open={open}
        onClose={onClose}
        title="บันทึกต่ออายุภาษี / ซ่อมบำรุง / เปลี่ยนสถานะ"
        subtitle="ทำงานแบบ Atomic Transaction ผ่าน RPC vehicleapp.fn_record_vehicle_activity"
        icon="fa-clipboard-check"
        size="xl"
        preventBackdropClose={submitting}
        footer={
          <>
            <button type="button" onClick={onClose} disabled={submitting} className="bma-btn-outline">
              ยกเลิก
            </button>
            <button
              type="submit"
              form="activity-record-form"
              disabled={submitting || selectedVehicleIds.length === 0}
              className="bma-btn-primary"
            >
              <i className={`fa-solid ${submitting ? 'fa-spinner fa-spin' : 'fa-check-double'}`} />
              <span>
                {submitting
                  ? 'กำลังบันทึก...'
                  : `บันทึกรายการ${selectedVehicleIds.length > 0 ? ` (${selectedVehicleIds.length} คัน)` : ''}`}
              </span>
            </button>
          </>
        }
      >
        <form id="activity-record-form" onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2.5">
              <i className="fa-solid fa-circle-exclamation mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* 1. Activity Type Selection */}
          <div>
            <label className="bma-label">ประเภทรายการ *</label>
            <select
              value={activityType}
              onChange={(e) => handleChangeActivityType(e.target.value as ActivityTypeCode)}
              className="bma-input font-bold"
            >
              {availableActivityTypes.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.code === 'TAX_RENEWAL' && hasOtherSelected
                    ? 'ต่ออายุใบอนุญาต (เสาผูกเรือ / อื่นๆ)'
                    : t.labelTh}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Mode Toggle (Single vs Multi-Vehicle Batch) */}
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="bma-label mb-0">
                ยานพาหนะที่ต้องการดำเนินการ * ({eligibleVehicles.length} คันที่มีสิทธิ์)
              </label>

              <div className="flex flex-wrap items-center gap-3">
                {activityType === 'TAX_RENEWAL' && (
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeNormalForTax}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIncludeNormalForTax(next);
                        if (!next) {
                          const nextEligible = new Set(
                            getEligibleVehiclesForActivity(vehicles, activityType, {
                              includeNormalForTaxRenewal: false,
                            }).map((v) => v.id)
                          );
                          setSelectedVehicleIds((prev) => prev.filter((id) => nextEligible.has(id)));
                        }
                      }}
                      className="rounded border-violet-300 text-[#6D28D9] focus:ring-violet-500"
                    />
                    <span>รวมสถานะปกติ (ต่อล่วงหน้า)</span>
                  </label>
                )}

                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#6D28D9] dark:text-violet-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isMultiMode}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIsMultiMode(next);
                      if (!next && selectedVehicleIds.length > 1) {
                        setSelectedVehicleIds(selectedVehicleIds.slice(0, 1));
                      }
                    }}
                    className="rounded border-violet-300 text-[#6D28D9] focus:ring-violet-500"
                  />
                  <span>บันทึกหลายคันพร้อมกัน (Batch)</span>
                </label>
              </div>
            </div>

            {!isMultiMode ? (
              <div className="flex gap-2">
                <select
                  value={selectedVehicleIds[0] || ''}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const nextIds = nextId ? [nextId] : [];
                    setSelectedVehicleIds(nextIds);
                    applyOtherSelectionDefaults(nextIds, activityType);
                  }}
                  className="bma-input flex-1"
                >
                  <option value="">-- กรุณาเลือกยานพาหนะ --</option>
                  {eligibleVehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      [{v.vehicle_type_name}] {v.vehicle_label} ({v.department_name || v.office_name || '-'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setPickerOpen(true)}
                  className="bma-btn-outline shrink-0"
                >
                  <i className="fa-solid fa-magnifying-glass" />
                  <span>ค้นหา</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    เลือกแล้ว <strong className="text-[#6D28D9] dark:text-violet-300">{selectedVehicles.length}</strong> รายการ
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    className="bma-btn-outline py-1.5 px-3 text-xs"
                  >
                    <i className="fa-solid fa-plus" />
                    <span>เลือก / แก้ไขรายการยานพาหนะ</span>
                  </button>
                </div>

                {selectedVehicles.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-violet-300 dark:border-[#3B2D66] py-5 text-center text-xs text-slate-400">
                    ยังไม่ได้เลือกยานพาหนะ — กดปุ่ม &ldquo;เลือก / แก้ไขรายการยานพาหนะ&rdquo; ด้านบน
                  </div>
                ) : (
                  <ul className="max-h-40 overflow-y-auto divide-y divide-violet-100/70 dark:divide-[#3B2D66] rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66]">
                    {selectedVehicles.map((v) => (
                      <li key={v.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-bold text-slate-800 dark:text-white truncate">
                            [{v.vehicle_type_name}] {v.vehicle_label}
                          </span>
                          <VehicleStatusBadge status={v.computed_status_code || v.status_code} />
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedVehicleIds((prev) => prev.filter((id) => id !== v.id))
                          }
                          aria-label="นำออก"
                          className="w-6 h-6 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0"
                        >
                          <i className="fa-solid fa-xmark" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* 3. Dynamic Fields by Activity Type */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className={activityType === 'TAX_RENEWAL' ? 'sm:col-span-2' : ''}>
              <label className="bma-label">
                {activityType === 'TAX_RENEWAL' && hasVesselSelected
                  ? 'เลขที่ใบอนุญาตเรือ (บังคับสำหรับเรือ) *'
                  : activityType === 'TAX_RENEWAL' && hasOtherSelected
                    ? 'เลขที่ใบอนุญาต (เสาผูกเรือ / อื่นๆ)'
                    : 'เลขที่เอกสาร / ใบเสร็จ / หนังสืออ้างอิง'}
              </label>
              <input
                type="text"
                value={documentNo}
                onChange={(e) => setDocumentNo(e.target.value)}
                placeholder={
                  activityType === 'TAX_RENEWAL'
                    ? hasVesselSelected
                      ? 'ระบุเลขที่ใบอนุญาตใช้เรือ...'
                      : hasOtherSelected
                        ? 'ระบุเลขที่ใบอนุญาตเสาผูกเรือ (เช่น กท.สป.01/2570)'
                        : 'เช่น ใบเสร็จรับเงิน / เล่มทะเบียน (ถ้าว่างระบบใส่ "ต่อภาษีประจำปี")'
                    : 'เลขที่หนังสือ / ใบส่งซ่อม / เลขที่เอกสารอ้างอิง'
                }
                className="bma-input"
              />
            </div>

            <div>
              <label className="bma-label">
                {activityType === 'TAX_RENEWAL'
                  ? hasOtherSelected
                    ? 'วันที่อนุญาตใหม่ (พ.ศ.) · คำนวณ +1 ปีอัตโนมัติ'
                    : 'วันที่อนุญาต / วันที่ต่ออายุ (พ.ศ.)'
                  : activityType === 'MAINTENANCE_COMPLETE'
                    ? 'วันที่ดำเนินการ (วันตรวจรับในแบบ 6)'
                    : activityType === 'DISPOSE'
                      ? 'วันที่จำหน่าย (พ.ศ.)'
                      : 'วันที่ดำเนินการ (พ.ศ.)'}
              </label>
              <ThaiDatePicker
                value={startDate}
                onChange={(nextIso) => {
                  setStartDate(nextIso);
                  if (activityType === 'TAX_RENEWAL' && hasOtherSelected) {
                    const autoExpiry = addOneYearIso(nextIso);
                    if (autoExpiry) setExpiryDate(autoExpiry);
                  }
                }}
                showThaiPreview
              />
            </div>

            {activityType === 'TAX_RENEWAL' && (
              <div>
                <label className="bma-label">วันสิ้นอายุใหม่ (พ.ศ.) *</label>
                <ThaiDatePicker
                  value={expiryDate}
                  onChange={setExpiryDate}
                  showThaiPreview
                  placeholder="ระบุวันสิ้นอายุใหม่ เช่น 30/09/2570"
                />
              </div>
            )}

            {isMaintenanceActivity && (
              <>
                <div>
                  <label className="bma-label">เลขระยะทางเมื่อเข้าซ่อม (กม.)</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={odometerKm}
                    onChange={(e) => setOdometerKm(e.target.value)}
                    placeholder="เช่น 125400"
                    className="bma-input"
                  />
                </div>

                <div>
                  <label className="bma-label">สถานที่ซ่อม</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="ระบุชื่ออู่ซ่อม ศูนย์บริการ หรือกองโรงงานช่างกล..."
                    className="bma-input"
                  />
                </div>

                <div className="sm:col-span-2 rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[#6D28D9] dark:text-violet-300 flex items-center gap-2">
                      <i className="fa-solid fa-wrench" />
                      {activityType === 'MAINTENANCE_COMPLETE'
                        ? 'รายการซ่อม + ราคา (ทางเลือก กรณีสรุปค่าใช้จ่ายจริง)'
                        : 'รายการซ่อม + ราคา (สามารถกดเพิ่มได้หลายรายการ)'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setRepairItems((prev) => [...prev, createEmptyRepairItem(prev.length)])
                      }
                      className="bma-btn-outline text-xs py-1 px-2.5 border-violet-400/50 text-[#6D28D9] dark:text-violet-300"
                    >
                      <i className="fa-solid fa-plus" />
                      <span>เพิ่มรายการซ่อม</span>
                    </button>
                  </div>

                  {repairItems.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-2.5 rounded-xl border border-dashed border-[#D8C7F7] dark:border-[#4C3985]">
                      ยังไม่มีรายการซ่อม — กดปุ่ม &ldquo;+ เพิ่มรายการซ่อม&rdquo; เพื่อบันทึกรายการและราคาสำหรับแบบ 6
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {repairItems.map((item, idx) => (
                        <div
                          key={item.key}
                          className="grid grid-cols-1 sm:grid-cols-[1fr_160px_auto] gap-2 items-center"
                        >
                          <input
                            type="text"
                            aria-label={`รายการซ่อมแถวที่ ${idx + 1}`}
                            value={item.description}
                            onChange={(e) =>
                              setRepairItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, description: e.target.value } : row
                                )
                              )
                            }
                            placeholder={`รายการซ่อมที่ ${idx + 1} (เช่น เปลี่ยนน้ำมันเครื่อง / ผ้าเบรก)`}
                            className="bma-input text-xs"
                          />
                          <input
                            type="number"
                            aria-label={`ราคาแถวที่ ${idx + 1} (บาท)`}
                            min={0}
                            step="0.01"
                            value={item.amount}
                            onChange={(e) =>
                              setRepairItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, amount: e.target.value } : row
                                )
                              )
                            }
                            placeholder="ราคา (บาท)"
                            className="bma-input text-xs text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setRepairItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`ลบรายการซ่อมแถวที่ ${idx + 1}`}
                            className="w-8 h-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center text-xs justify-self-end"
                          >
                            <i className="fa-solid fa-trash-can" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pt-2 border-t border-[#E4DCF5] dark:border-[#3B2D66] flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-600 dark:text-slate-300">
                      ยอดรวมค่าซ่อม ({repairItems.filter((r) => r.description.trim() || r.amount.trim()).length} รายการ)
                    </span>
                    <span className="font-extrabold text-[#6D28D9] dark:text-violet-300">
                      รวมเป็นเงิน {formatBaht(repairItemsTotal)} บาท
                    </span>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="bma-label">หมายเหตุ (สำหรับแบบ 6 - ทางเลือก)</label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="เช่น ซ่อมตามรอบระยะทาง / เปลี่ยนอะไหล่แท้..."
                    className="bma-input"
                  />
                </div>
              </>
            )}
          </div>

          <div>
            <label className="bma-label">รายละเอียดเพิ่มเติม</label>
            <textarea
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              rows={2}
              placeholder="บันทึกรายละเอียดอาการเสีย ผลการซ่อม เหตุผลการยุบสภาพ/จำหน่าย หรือหมายเหตุ..."
              className="bma-input"
            />
          </div>

          {/* 4. Evidence File Upload (GAS Google Drive Bridge) */}
          <div>
            <label className="bma-label">
              ไฟล์หลักฐาน PDF / JPG / PNG (สูงสุด {maxFileMb} MB){' '}
              {activityType === 'TAX_RENEWAL' && hasVesselSelected && canUploadFile
                ? '* (บังคับสำหรับเรือ)'
                : '(ทางเลือก)'}
            </label>
            {canUploadFile ? (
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
                      setFile(null);
                      return;
                    }
                  }
                  setFile(f);
                }}
                className="bma-input text-xs file:mr-3 file:py-1 file:px-3 file:rounded-lg file:border-0 file:bg-[#6D28D9] file:text-white file:text-xs file:font-bold"
              />
            ) : (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <i className="fa-solid fa-circle-info mr-1.5" />
                ยังไม่ได้ตั้งค่า <code>gas_drive_bridge_url</code> และ <code>activity_folder_id</code> ในหน้าตั้งค่า (สามารถบันทึกรายการได้โดยยังไม่แนบไฟล์)
              </div>
            )}
          </div>

          {/* 5. Contextual State Transition Hint */}
          <div className="rounded-xl bg-[#F3EEFF] dark:bg-violet-950/30 border border-[#E4DCF5] dark:border-violet-800/70 px-4 py-3 text-xs text-violet-900 dark:text-violet-200 flex items-start gap-2.5">
            <i className={`fa-solid ${activeMeta.icon} mt-0.5 text-[#6D28D9] dark:text-violet-300`} />
            <div>
              <p className="font-extrabold">
                {activityType === 'TAX_RENEWAL' && hasOtherSelected
                  ? 'ต่ออายุใบอนุญาต (เสาผูกเรือ / อื่นๆ)'
                  : activeMeta.labelTh}
              </p>
              <p className="mt-0.5 opacity-90">{activeMeta.hint}</p>
            </div>
          </div>
        </form>
      </ResponsiveModal>

      <VehiclePickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        mode={isMultiMode ? 'multi' : 'single'}
        vehicles={eligibleVehicles}
        vehicleTypes={vehicleTypes}
        selectedIds={selectedVehicleIds}
        onConfirm={(ids) => {
          setSelectedVehicleIds(ids);
          applyOtherSelectionDefaults(ids, activityType);
        }}
      />
    </>
  );
}
