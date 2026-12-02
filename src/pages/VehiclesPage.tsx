import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import {
  OrgHierarchyFilter,
  type OrgFilterState,
} from '@/components/common/OrgHierarchyFilter';
import { StatusTagChips, type TagChipOption } from '@/components/common/StatusTagChips';
import { VehicleFormModal } from '@/components/vehicles/VehicleFormModal';
import { VehicleDetailModal } from '@/components/vehicles/VehicleDetailModal';
import { VehicleDirectoryColGroup } from '@/components/vehicles/VehicleDirectoryColGroup';
import { openVehiclesRegistryPrintTab } from '@/features/vehicle-print/vehiclePrintNavigation';
import {
  ALL_VEHICLE_STATUS_ORDER,
  TERMINAL_STATUS_CODES,
  VEHICLE_STATUS_MAP,
} from '@/lib/vehicleStatus';
import { resolveVehicleAssetCategory, resolveVehicleOrgLabel } from '@/lib/reportUtils';
import { exportVehicleReportToExcel } from '@/lib/excelExport';
import { formatThaiDate, getTodayBeFileTag, getTodayIsoBangkok } from '@/lib/thaiDate';
import { formatAssetCodeDisplay, normalizeEnglishUpper } from '@/lib/vehicleFormUtils';
import {
  formatCaretakerPositionLevel,
  formatVehicleCaretakerPositionLevel,
} from '@/lib/caretakerFormatter';
import {
  useAuthStore,
  isVehicleAdminOrAbove,
  isVehicleSuperAdmin,
  resolveEffectiveVehicleAdminScope,
} from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import { confirmDialog } from '@/stores/useConfirmStore';
import type {
  AssetCategory,
  VehicleEnrichedRow,
  VehicleStatusCode,
  VehicleUsageType,
} from '@/types/vehicle.types';

type SortKey = 'status' | 'type' | 'expiry' | 'code';
type GroupMode = 'status' | 'type' | 'org';

const STATUS_COLOR_HEX: Record<VehicleStatusCode, string> = {
  EXPIRED: '#E11D48',
  MAINTENANCE_EXPIRED: '#BE123C',
  WARNING: '#D97706',
  MAINTENANCE_WARNING: '#B45309',
  MAINTENANCE: '#0284C7',
  NORMAL: '#059669',
  DECOMMISSIONED: '#64748B',
  DISPOSED: '#475569',
};

const CATEGORY_COLOR_HEX: Record<AssetCategory, string> = {
  CAR: '#6D28D9',
  VESSEL: '#0284C7',
  OTHER: '#D97706',
};

function parseStatusParam(raw: string | null): VehicleStatusCode[] {
  if (!raw) return [];
  const validSet = new Set<string>(ALL_VEHICLE_STATUS_ORDER);
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s): s is VehicleStatusCode => validSet.has(s))
    )
  );
}

function formatOrgHierarchyLabel(v: VehicleEnrichedRow): string {
  const office = v.office_name?.trim() || '';
  const dept = v.department_name?.trim() || '';
  if (office && dept && office !== dept) {
    return `${office} > ${dept}`;
  }
  return dept || office || 'ไม่ระบุส่วนราชการ';
}

interface SubGroup {
  key: string;
  label: string;
  icon: string;
  rows: VehicleEnrichedRow[];
}

interface SplitTableSection {
  id: string;
  titlePrefix: string;
  label: string;
  colorHex: string;
  icon?: string;
  rows: VehicleEnrichedRow[];
  subGroups: SubGroup[];
}

function groupRowsByOrg(rows: VehicleEnrichedRow[]): SubGroup[] {
  const map = new Map<string, VehicleEnrichedRow[]>();
  for (const v of rows) {
    const label = formatOrgHierarchyLabel(v);
    if (!map.has(label)) map.set(label, []);
    map.get(label)!.push(v);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'th'))
    .map(([label, grpRows]) => ({
      key: label,
      label,
      icon: 'fa-sitemap',
      rows: grpRows,
    }));
}

function groupRowsByType(rows: VehicleEnrichedRow[]): SubGroup[] {
  const map = new Map<
    string,
    { label: string; icon: string; sortOrder: number; rows: VehicleEnrichedRow[] }
  >();
  for (const v of rows) {
    const key = v.vehicle_type_code || v.vehicle_type_name || 'UNKNOWN';
    if (!map.has(key)) {
      const cat = resolveVehicleAssetCategory(v);
      const fallbackIcon = cat === 'OTHER' ? 'fa-anchor' : cat === 'VESSEL' ? 'fa-ship' : 'fa-car-side';
      map.set(key, {
        label: v.vehicle_type_name || 'ไม่ระบุประเภท',
        icon: v.vehicle_type_icon || fallbackIcon,
        sortOrder: v.vehicle_type_sort_order ?? 9999,
        rows: [],
      });
    }
    map.get(key)!.rows.push(v);
  }
  return Array.from(map.entries())
    .sort(([, a], [, b]) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.label.localeCompare(b.label, 'th');
    })
    .map(([key, item]) => ({
      key,
      label: item.label,
      icon: item.icon,
      rows: item.rows,
    }));
}

async function exportFilteredWithOthersToExcel(params: {
  rows: VehicleEnrichedRow[];
  departmentLabel: string;
  reporterName: string;
  reporterPosition?: string;
}): Promise<string> {
  const mod = await import('exceljs');
  const ExcelJS =
    mod.default && typeof mod.default.Workbook === 'function'
      ? mod.default
      : (mod as unknown as typeof mod.default);
  const wb = new ExcelJS.Workbook();
  wb.creator = params.reporterName || 'Vehicle App';
  wb.created = new Date();

  const headerFill = {
    type: 'pattern' as const,
    pattern: 'solid' as const,
    fgColor: { argb: 'FF6D28D9' },
  };
  const headerFont = { name: 'Sarabun', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  const bodyFont = { name: 'Sarabun', size: 11 };

  const ws = wb.addWorksheet('ทะเบียนยานพาหนะและทรัพย์สิน');
  ws.columns = [
    { header: 'ลำดับ', key: 'no', width: 8 },
    { header: 'รหัส', key: 'code', width: 12 },
    { header: 'หมวดหมู่', key: 'category', width: 14 },
    { header: 'ประเภท', key: 'type', width: 20 },
    { header: 'ทะเบียน / ชื่อเรือ / ชื่อทรัพย์สิน', key: 'label', width: 28 },
    { header: 'เลขที่ใบอนุญาต / ยี่ห้อ-รุ่น', key: 'detail', width: 24 },
    { header: 'สังกัด', key: 'org', width: 32 },
    { header: 'ผู้ดูแล', key: 'caretaker', width: 28 },
    { header: 'วันสิ้นอายุ (พ.ศ.)', key: 'expiry', width: 16 },
    { header: 'สถานะ', key: 'status', width: 24 },
  ];

  ws.insertRow(1, [
    `ทะเบียนยานพาหนะและทรัพย์สิน (${params.departmentLabel}) · วันที่ส่งออก: ${formatThaiDate(
      getTodayIsoBangkok(),
      'long'
    )}`,
  ]);
  ws.mergeCells('A1:J1');
  ws.getCell('A1').font = { name: 'Sarabun', size: 13, bold: true, color: { argb: 'FF5B21B6' } };
  ws.insertRow(2, [
    `ผู้ส่งออก: ${params.reporterName}${params.reporterPosition ? ` (${params.reporterPosition})` : ''} · จำนวน ${params.rows.length.toLocaleString()} รายการ`,
  ]);
  ws.mergeCells('A2:J2');
  ws.getCell('A2').font = { name: 'Sarabun', size: 10, color: { argb: 'FF475569' } };
  ws.insertRow(3, []);

  ws.getRow(4).eachCell((c) => {
    c.fill = headerFill;
    c.font = headerFont;
    c.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  params.rows.forEach((v, idx) => {
    const cat = resolveVehicleAssetCategory(v);
    const st = v.computed_status_code || v.status_code;
    const posLevel = formatVehicleCaretakerPositionLevel(v);
    const caretakerText = v.caretaker_name
      ? posLevel
        ? `${v.caretaker_name} (${posLevel})`
        : v.caretaker_name
      : '-';
    const linkedCount = v.linked_vessels_count ?? v.linked_vessels?.length ?? 0;
    const detailText =
      cat === 'OTHER'
        ? [v.license_no, linkedCount > 0 ? `ผูกเรือ ${linkedCount} ลำ` : null]
            .filter(Boolean)
            .join(' · ') || '-'
        : cat === 'VESSEL'
          ? v.vessel_license_no || '-'
          : [v.brand, v.model].filter(Boolean).join(' ') || '-';

    const row = ws.addRow({
      no: idx + 1,
      code: v.vehicle_code,
      category: cat === 'OTHER' ? 'อื่นๆ/เสาผูกเรือ' : cat === 'VESSEL' ? 'เรือราชการ' : 'รถราชการ',
      type: v.vehicle_type_name || '-',
      label: cat === 'OTHER' ? v.asset_name || v.vehicle_label : v.vehicle_label,
      detail: detailText,
      org: formatOrgHierarchyLabel(v),
      caretaker: caretakerText,
      expiry: formatThaiDate(v.current_expiry_date, 'numeric') || '-',
      status: VEHICLE_STATUS_MAP[st]?.labelTh ?? st,
    });
    row.font = bodyFont;
  });

  const fileName = `ทะเบียนยานพาหนะและทรัพย์สิน_${getTodayBeFileTag()}.xlsx`;
  const rawBuffer = await wb.xlsx.writeBuffer();
  const buffer =
    rawBuffer instanceof ArrayBuffer
      ? rawBuffer
      : new Uint8Array(rawBuffer as Uint8Array).slice().buffer;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return fileName;
}

export function VehiclesPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const showToast = useUiStore((s) => s.showToast);

  const user = useAuthStore((s) => s.user);
  const personnel = useAuthStore((s) => s.personnel);
  const appPermission = useAuthStore((s) => s.appPermission);
  const canManage = isVehicleAdminOrAbove(user, appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);
  const adminScope = isSuper ? null : resolveEffectiveVehicleAdminScope(user, appPermission);

  const { settings } = useAppSettings(true);

  const [search, setSearch] = useState('');
  const [orgFilter, setOrgFilter] = useState<OrgFilterState>(() => ({
    officeId:
      adminScope?.scope_level_no === 2
        ? adminScope.org_unit_id
        : adminScope?.scope_level_no === 3
          ? adminScope.parent_office_id || ''
          : '',
    departmentId: adminScope?.scope_level_no === 3 ? adminScope.org_unit_id : '',
    divisionId: '',
  }));
  const [selectedTypeCodes, setSelectedTypeCodes] = useState<string[]>([]);
  const [selectedStatusCodes, setSelectedStatusCodes] = useState<VehicleStatusCode[]>(() =>
    parseStatusParam(searchParams.get('status'))
  );
  const [usageTypeFilter, setUsageTypeFilter] = useState<'ALL' | VehicleUsageType>('ALL');
  const [groupMode, setGroupMode] = useState<GroupMode>('status');
  const [sortBy, setSortBy] = useState<SortKey>('status');
  const [exporting, setExporting] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleEnrichedRow | null>(null);
  const [detailVehicleId, setDetailVehicleId] = useState<string | null>(null);

  // Sync `?status=...` query parameter deep-links (e.g. from DashboardPage KPI cards)
  useEffect(() => {
    const parsed = parseStatusParam(searchParams.get('status'));
    setSelectedStatusCodes((prev) => {
      if (prev.length === parsed.length && prev.every((v, i) => v === parsed[i])) {
        return prev;
      }
      return parsed;
    });
  }, [searchParams]);

  const handleStatusChipsChange = useCallback(
    (nextIds: string[]) => {
      const nextCodes = nextIds.filter((id): id is VehicleStatusCode =>
        ALL_VEHICLE_STATUS_ORDER.includes(id as VehicleStatusCode)
      );
      setSelectedStatusCodes(nextCodes);
      const nextParams = new URLSearchParams(searchParams);
      if (nextCodes.length === 0) {
        nextParams.delete('status');
      } else {
        nextParams.set('status', nextCodes.join(','));
      }
      setSearchParams(nextParams, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const { data: vehicles = [], isLoading } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
  });

  const detailVehicle = useMemo(
    () => (detailVehicleId ? vehicles.find((v) => v.id === detailVehicleId) ?? null : null),
    [vehicles, detailVehicleId]
  );

  const { data: vehicleTypes = [] } = useQuery({
    queryKey: QUERY_KEYS.vehicleTypes,
    queryFn: vehicleService.listVehicleTypes,
  });

  const { data: orgUnits = [] } = useQuery({
    queryKey: QUERY_KEYS.portalOrgUnits,
    queryFn: portalDirectoryService.listOrgUnits,
    staleTime: 5 * 60_000,
  });

  const activeVehicleTypes = useMemo(
    () =>
      vehicleTypes
        .filter((vt) => vt.is_active !== false)
        .sort((a, b) => {
          const ord = (a.sort_order ?? 9999) - (b.sort_order ?? 9999);
          if (ord !== 0) return ord;
          return a.name_th.localeCompare(b.name_th, 'th');
        }),
    [vehicleTypes]
  );

  const existingProvinces = useMemo(
    () =>
      Array.from(
        new Set(vehicles.map((v) => v.province).filter((p): p is string => Boolean(p)))
      ).sort(),
    [vehicles]
  );

  const existingBrands = useMemo(
    () =>
      Array.from(
        new Set(
          vehicles
            .map((v) => normalizeEnglishUpper(v.brand || ''))
            .filter((b): b is string => Boolean(b))
        )
      ).sort((a, b) => a.localeCompare(b)),
    [vehicles]
  );

  const existingModels = useMemo(
    () =>
      Array.from(
        new Set(
          vehicles
            .map((v) => normalizeEnglishUpper(v.model || ''))
            .filter((m): m is string => Boolean(m))
        )
      ).sort((a, b) => a.localeCompare(b)),
    [vehicles]
  );

  // Step 1: Filter by Search + OrgHierarchyFilter + VehicleUsageType
  const searchAndOrgFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (orgFilter.officeId && v.office_id !== orgFilter.officeId) return false;
      if (orgFilter.departmentId && v.department_id !== orgFilter.departmentId) return false;
      if (orgFilter.divisionId && v.division_id !== orgFilter.divisionId) return false;
      if (usageTypeFilter !== 'ALL') {
        if (resolveVehicleAssetCategory(v) !== 'CAR') return false;
        const vUsage: VehicleUsageType = v.vehicle_usage_type || 'CENTRAL';
        if (vUsage !== usageTypeFilter) return false;
      }
      if (!q) return true;

      const hay = [
        v.vehicle_label,
        v.license_plate,
        v.province,
        v.vessel_name,
        v.vessel_license_no,
        v.asset_name,
        v.license_no,
        v.asset_code,
        formatAssetCodeDisplay(v.asset_code),
        v.brand,
        v.model,
        v.vehicle_code,
        v.vehicle_type_name,
        v.caretaker_name,
        v.office_name,
        v.department_name,
        v.division_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [vehicles, search, orgFilter, usageTypeFilter]);

  // Live counts for Type chips (conditioned on search + org + selected statuses)
  const statusScopedForTypeCounts = useMemo(() => {
    if (selectedStatusCodes.length === 0) return searchAndOrgFiltered;
    const set = new Set(selectedStatusCodes);
    return searchAndOrgFiltered.filter((v) => set.has(v.computed_status_code || v.status_code));
  }, [searchAndOrgFiltered, selectedStatusCodes]);

  // Live counts for Status chips (conditioned on search + org + selected types)
  const typeScopedForStatusCounts = useMemo(() => {
    if (selectedTypeCodes.length === 0) return searchAndOrgFiltered;
    const set = new Set(selectedTypeCodes);
    return searchAndOrgFiltered.filter((v) => set.has(v.vehicle_type_code));
  }, [searchAndOrgFiltered, selectedTypeCodes]);

  const typeChipOptions = useMemo<TagChipOption[]>(() => {
    const countByCode = new Map<string, number>();
    for (const v of statusScopedForTypeCounts) {
      countByCode.set(v.vehicle_type_code, (countByCode.get(v.vehicle_type_code) || 0) + 1);
    }

    return [
      {
        id: 'ALL',
        label: 'ทุกประเภท',
        count: statusScopedForTypeCounts.length,
        colorHex: '#6D28D9',
        icon: 'fa-layer-group',
      },
      ...activeVehicleTypes.map((vt) => {
        const cat: AssetCategory =
          vt.asset_category === 'OTHER'
            ? 'OTHER'
            : vt.asset_category === 'VESSEL' || vt.is_vessel
              ? 'VESSEL'
              : 'CAR';
        return {
          id: vt.code,
          label: vt.name_th,
          count: countByCode.get(vt.code) || 0,
          colorHex: CATEGORY_COLOR_HEX[cat],
          icon: vt.icon_name,
        };
      }),
    ];
  }, [activeVehicleTypes, statusScopedForTypeCounts]);

  const statusChipOptions = useMemo<TagChipOption[]>(() => {
    const countByStatus = new Map<VehicleStatusCode, number>();
    for (const v of typeScopedForStatusCounts) {
      const st = v.computed_status_code || v.status_code;
      countByStatus.set(st, (countByStatus.get(st) || 0) + 1);
    }

    return [
      {
        id: 'ALL',
        label: 'ทุกสถานะ',
        count: typeScopedForStatusCounts.length,
        colorHex: '#6D28D9',
        icon: 'fa-layer-group',
      },
      ...ALL_VEHICLE_STATUS_ORDER.map((code) => ({
        id: code,
        label: VEHICLE_STATUS_MAP[code].labelTh,
        count: countByStatus.get(code) || 0,
        colorHex: STATUS_COLOR_HEX[code],
        icon: VEHICLE_STATUS_MAP[code].icon,
      })),
    ];
  }, [typeScopedForStatusCounts]);

  // Final filtered + sorted list
  const filtered = useMemo(() => {
    const typeSet = selectedTypeCodes.length > 0 ? new Set(selectedTypeCodes) : null;
    const statusSet = selectedStatusCodes.length > 0 ? new Set(selectedStatusCodes) : null;

    const list = searchAndOrgFiltered.filter((v) => {
      if (typeSet && !typeSet.has(v.vehicle_type_code)) return false;
      if (statusSet && !statusSet.has(v.computed_status_code || v.status_code)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'status') {
        const pa = VEHICLE_STATUS_MAP[a.computed_status_code || a.status_code]?.priority ?? 99;
        const pb = VEHICLE_STATUS_MAP[b.computed_status_code || b.status_code]?.priority ?? 99;
        if (pa !== pb) return pa - pb;
      } else if (sortBy === 'type') {
        const orderA = a.vehicle_type_sort_order ?? 9999;
        const orderB = b.vehicle_type_sort_order ?? 9999;
        if (orderA !== orderB) return orderA - orderB;
        const cmp = (a.vehicle_type_name || '').localeCompare(b.vehicle_type_name || '', 'th');
        if (cmp !== 0) return cmp;
      } else if (sortBy === 'expiry') {
        const cmp = String(a.current_expiry_date || '9999-12-31').localeCompare(
          String(b.current_expiry_date || '9999-12-31')
        );
        if (cmp !== 0) return cmp;
      }
      return String(a.vehicle_code || '').localeCompare(String(b.vehicle_code || ''));
    });
  }, [searchAndOrgFiltered, selectedTypeCodes, selectedStatusCodes, sortBy]);

  // Live header summary counts
  const activeVehiclesCount = useMemo(
    () =>
      vehicles.filter((v) => !TERMINAL_STATUS_CODES.has(v.computed_status_code || v.status_code))
        .length,
    [vehicles]
  );

  const filteredCategoryBreakdown = useMemo(() => {
    let cars = 0;
    let vessels = 0;
    let others = 0;
    for (const v of filtered) {
      const cat = resolveVehicleAssetCategory(v);
      if (cat === 'OTHER') others += 1;
      else if (cat === 'VESSEL') vessels += 1;
      else cars += 1;
    }
    return { cars, vessels, others };
  }, [filtered]);

  // 3-Mode Split Directory Table Sections
  const tableSections = useMemo<SplitTableSection[]>(() => {
    if (groupMode === 'status') {
      const targetStatuses =
        selectedStatusCodes.length > 0
          ? ALL_VEHICLE_STATUS_ORDER.filter((code) => selectedStatusCodes.includes(code))
          : ALL_VEHICLE_STATUS_ORDER;

      const sections: SplitTableSection[] = [];
      for (const code of targetStatuses) {
        const rows = filtered.filter((v) => (v.computed_status_code || v.status_code) === code);
        if (rows.length === 0 && selectedStatusCodes.length === 0) continue;
        sections.push({
          id: `status::${code}`,
          titlePrefix: 'สถานะ',
          label: VEHICLE_STATUS_MAP[code].labelTh,
          colorHex: STATUS_COLOR_HEX[code],
          icon: VEHICLE_STATUS_MAP[code].icon,
          rows,
          subGroups: groupRowsByOrg(rows),
        });
      }
      return sections;
    }

    if (groupMode === 'type') {
      const map = new Map<
        string,
        {
          label: string;
          sortOrder: number;
          cat: AssetCategory;
          icon: string;
          rows: VehicleEnrichedRow[];
        }
      >();
      for (const v of filtered) {
        const key = v.vehicle_type_code || v.vehicle_type_name || 'UNKNOWN';
        if (!map.has(key)) {
          const cat = resolveVehicleAssetCategory(v);
          map.set(key, {
            label: v.vehicle_type_name || 'ไม่ระบุประเภท',
            sortOrder: v.vehicle_type_sort_order ?? 9999,
            cat,
            icon:
              v.vehicle_type_icon ||
              (cat === 'OTHER' ? 'fa-anchor' : cat === 'VESSEL' ? 'fa-ship' : 'fa-car-side'),
            rows: [],
          });
        }
        map.get(key)!.rows.push(v);
      }
      return Array.from(map.entries())
        .sort(([, a], [, b]) => {
          if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
          return a.label.localeCompare(b.label, 'th');
        })
        .map(([key, item]) => ({
          id: `type::${key}`,
          titlePrefix: 'ประเภท',
          label: item.label,
          colorHex: CATEGORY_COLOR_HEX[item.cat],
          icon: item.icon,
          rows: item.rows,
          subGroups: groupRowsByOrg(item.rows),
        }));
    }

    // groupMode === 'org'
    const orgMap = new Map<string, VehicleEnrichedRow[]>();
    for (const v of filtered) {
      const label = formatOrgHierarchyLabel(v);
      if (!orgMap.has(label)) orgMap.set(label, []);
      orgMap.get(label)!.push(v);
    }
    return Array.from(orgMap.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'th'))
      .map(([orgLabel, rows]) => ({
        id: `org::${orgLabel}`,
        titlePrefix: 'สังกัด',
        label: orgLabel,
        colorHex: '#6D28D9',
        icon: 'fa-sitemap',
        rows,
        subGroups: groupRowsByType(rows),
      }));
  }, [groupMode, filtered, selectedStatusCodes]);

  const hasUnlockedOrgFilter = useMemo(() => {
    const isLv2Locked = Boolean(adminScope?.scope_level_no === 2);
    const isLv3Locked = Boolean(adminScope?.scope_level_no === 3);
    if (!isLv2Locked && !isLv3Locked) {
      return Boolean(orgFilter.officeId || orgFilter.departmentId || orgFilter.divisionId);
    }
    if (isLv2Locked) {
      return Boolean(orgFilter.departmentId || orgFilter.divisionId);
    }
    return Boolean(orgFilter.divisionId);
  }, [adminScope, orgFilter]);

  const hasActiveFilters = Boolean(
    search.trim() ||
      selectedTypeCodes.length > 0 ||
      selectedStatusCodes.length > 0 ||
      usageTypeFilter !== 'ALL' ||
      hasUnlockedOrgFilter
  );

  const handleClearAllFilters = () => {
    setSearch('');
    setSelectedTypeCodes([]);
    setUsageTypeFilter('ALL');
    handleStatusChipsChange([]);
    if (adminScope?.scope_level_no === 2) {
      setOrgFilter({ officeId: adminScope.org_unit_id, departmentId: '', divisionId: '' });
    } else if (adminScope?.scope_level_no === 3) {
      setOrgFilter((prev) => ({
        officeId: prev.officeId,
        departmentId: adminScope.org_unit_id,
        divisionId: '',
      }));
    } else {
      setOrgFilter({ officeId: '', departmentId: '', divisionId: '' });
    }
  };

  const handleOpenAdd = () => {
    setEditingVehicle(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (v: VehicleEnrichedRow) => {
    setEditingVehicle(v);
    setFormOpen(true);
  };

  const handleOpenPrintPreview = () => {
    if (filtered.length === 0) {
      showToast('ไม่มีข้อมูลยานพาหนะสำหรับพิมพ์รายงาน', 'warning');
      return;
    }
    const preparedByName = personnel?.full_name || user?.username || 'ผู้ใช้งาน';
    const preparedByPosition = formatCaretakerPositionLevel(personnel);
    const uniqueOrgs = Array.from(new Set(filtered.map((v) => resolveVehicleOrgLabel(v))));
    const departmentLabel =
      uniqueOrgs.length === 1 ? uniqueOrgs[0] : 'สรุปตามเงื่อนไขที่กรอง';

    const filterParts: string[] = [];
    if (usageTypeFilter === 'POSITION') filterParts.push('รถประจำตำแหน่ง (แบบ 1)');
    if (usageTypeFilter === 'CENTRAL') filterParts.push('ส่วนกลาง/รถรับรอง (แบบ 2)');
    if (selectedTypeCodes.length > 0) {
      filterParts.push(`ประเภท ${selectedTypeCodes.length} รายการ`);
    }
    if (selectedStatusCodes.length > 0) {
      filterParts.push(
        `สถานะ: ${selectedStatusCodes.map((s) => VEHICLE_STATUS_MAP[s].labelTh).join(', ')}`
      );
    }
    if (search.trim()) {
      filterParts.push(`คำค้น "${search.trim()}"`);
    }

    const win = openVehiclesRegistryPrintTab({
      vehicles: filtered,
      reportHeaderOrg: settings.reportHeaderOrg,
      reportHeaderSub: settings.reportHeaderSub,
      departmentLabel,
      filterSummary: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
      preparedByName,
      preparedByPosition,
      printedAtIso: getTodayIsoBangkok(),
    });
    if (!win) {
      showToast('เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตการเปิดแท็บใหม่เพื่อพิมพ์เอกสาร', 'warning');
    }
  };

  const handleExportExcel = async () => {
    if (filtered.length === 0) {
      showToast('ไม่มีข้อมูลยานพาหนะสำหรับส่งออก Excel', 'warning');
      return;
    }
    setExporting(true);
    try {
      const reporterName = personnel?.full_name || user?.username || 'ผู้ใช้งาน';
      const reporterPosition = formatCaretakerPositionLevel(personnel);
      const uniqueOrgs = Array.from(new Set(filtered.map((v) => resolveVehicleOrgLabel(v))));
      const departmentLabel =
        uniqueOrgs.length === 1 ? uniqueOrgs[0] : 'สรุปตามเงื่อนไขที่กรอง';

      const cars = filtered.filter((v) => resolveVehicleAssetCategory(v) === 'CAR');
      const vessels = filtered.filter((v) => resolveVehicleAssetCategory(v) === 'VESSEL');
      const others = filtered.filter((v) => resolveVehicleAssetCategory(v) === 'OTHER');

      let fileName: string;
      if (others.length === 0) {
        fileName = await exportVehicleReportToExcel({
          cars,
          vessels,
          departmentLabel,
          reporterName,
          reporterPosition,
          reportHeaderOrg: settings.reportHeaderOrg,
          reportHeaderSub: settings.reportHeaderSub,
          appDisplayName: settings.appDisplayName,
        });
      } else {
        fileName = await exportFilteredWithOthersToExcel({
          rows: filtered,
          departmentLabel,
          reporterName,
          reporterPosition,
        });
      }
      showToast(
        `ส่งออกข้อมูล ${filtered.length.toLocaleString()} รายการ (${fileName}) สำเร็จ`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ไม่สามารถส่งออกไฟล์ Excel ได้', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleDelete = async (v: VehicleEnrichedRow) => {
    const subtitleParts = [
      v.vehicle_type_name,
      v.department_name || v.office_name || undefined,
    ].filter(Boolean);
    const cat = resolveVehicleAssetCategory(v);

    const confirmed = await confirmDialog({
      variant: 'danger',
      icon: 'fa-solid fa-trash-can',
      title: 'ยืนยันการลบข้อมูลยานพาหนะ',
      subtitle: 'การดำเนินการนี้ไม่สามารถย้อนกลับได้',
      confirmText: 'ยืนยันลบข้อมูล',
      cancelText: 'ยกเลิก',
      targetCard: {
        icon:
          v.vehicle_type_icon ||
          (cat === 'OTHER' ? 'fa-anchor' : cat === 'VESSEL' ? 'fa-ship' : 'fa-car-side'),
        title: cat === 'OTHER' ? v.asset_name || v.vehicle_label : v.vehicle_label,
        badge: v.vehicle_code,
        subtitle: subtitleParts.join(' · ') || undefined,
      },
      warningNote: {
        tone: 'danger',
        text: 'ประวัติกิจกรรมต่อภาษี / ซ่อมบำรุงทั้งหมดของยานพาหนะรายการนี้จะถูกลบออกจากฐานข้อมูลไปด้วย',
      },
    });
    if (!confirmed) return;

    try {
      await vehicleService.deleteVehicle(v.id, {
        vehicle_code: v.vehicle_code,
        vehicle_label: v.vehicle_label,
      });
      showToast(`ลบยานพาหนะ ${v.vehicle_label} เรียบร้อยแล้ว`, 'success');
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.vehicles }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.activitiesAll }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.schemaHealth }),
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'ไม่สามารถลบยานพาหนะได้', 'error');
    }
  };

  const renderCategoryBadge = (v: VehicleEnrichedRow) => {
    const cat = resolveVehicleAssetCategory(v);
    const badgeCls =
      cat === 'OTHER'
        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
        : cat === 'VESSEL'
          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
          : 'bg-violet-500/12 text-[#6D28D9] dark:text-violet-300 border-violet-500/25';
    const icon =
      v.vehicle_type_icon ||
      (cat === 'OTHER' ? 'fa-anchor' : cat === 'VESSEL' ? 'fa-ship' : 'fa-car-side');
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeCls}`}
      >
        <i className={`fa-solid ${icon} text-[10px]`} />
        <span>{v.vehicle_type_name || 'ไม่ระบุประเภท'}</span>
      </span>
    );
  };

  return (
    <div className="space-y-5 pt-4">
      {/* Floating BMA Pastel Purple Gradient Header + Unified Filter Card */}
      <div className="bma-card">
        <div className="-mt-6 mx-4 sm:mx-6 rounded-2xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#A78BFA] text-white p-4 sm:p-5 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <i className="fa-solid fa-car-side" />
              <span>
                ทะเบียนยานพาหนะและทรัพย์สิน (แสดง {filtered.length.toLocaleString()} รายการ)
              </span>
            </h2>
            <p className="text-xs text-violet-100 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>
                ใช้งานอยู่ {activeVehiclesCount.toLocaleString()} / ทั้งหมด{' '}
                {vehicles.length.toLocaleString()} รายการ
              </span>
              <span className="opacity-60">·</span>
              <span>
                <i className="fa-solid fa-car mr-1" />
                รถราชการ {filteredCategoryBreakdown.cars.toLocaleString()}
              </span>
              <span className="opacity-60">·</span>
              <span>
                <i className="fa-solid fa-ship mr-1" />
                เรือราชการ {filteredCategoryBreakdown.vessels.toLocaleString()}
              </span>
              <span className="opacity-60">·</span>
              <span>
                <i className="fa-solid fa-anchor mr-1" />
                อื่นๆ/เสาผูกเรือ {filteredCategoryBreakdown.others.toLocaleString()}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canManage && (
              <button
                type="button"
                onClick={handleOpenAdd}
                className="px-3.5 py-2 rounded-xl bg-white text-[#5B21B6] hover:bg-violet-50 text-xs font-extrabold shadow-sm transition inline-flex items-center gap-1.5"
              >
                <i className="fa-solid fa-plus" />
                <span>เพิ่มยานพาหนะ</span>
              </button>
            )}

            <button
              type="button"
              disabled={filtered.length === 0}
              onClick={handleOpenPrintPreview}
              className="px-3.5 py-2 rounded-xl bg-white/95 hover:bg-amber-50 text-[#4C1D95] border border-amber-300/80 text-xs font-extrabold shadow-sm transition inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <i className="fa-solid fa-print text-amber-600" />
              <span>พิมพ์ / ส่งออก PDF</span>
            </button>

            <button
              type="button"
              disabled={exporting || filtered.length === 0}
              onClick={() => void handleExportExcel()}
              className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-900 text-xs font-extrabold shadow-sm transition inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <i className={`fa-solid ${exporting ? 'fa-spinner fa-spin' : 'fa-file-export'}`} />
              <span>{exporting ? 'กำลังส่งออก...' : 'ส่งออก Excel'}</span>
            </button>
          </div>
        </div>

        {/* Unified Filter Body */}
        <div className="p-5 space-y-4">
          {/* Search + Grouping Mode Switcher + Sort */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-lg">
              <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาทะเบียน, ชื่อเรือ, ชื่อเสาผูกเรือ, เลขใบอนุญาต, ยี่ห้อ/รุ่น, รหัส, ผู้ดูแล, สังกัด..."
                className="bma-input pl-9 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 3-Mode Primary Grouping Switcher */}
              <div
                className="inline-flex items-center rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-1 gap-1"
                role="group"
                aria-label="มุมมองการจัดกลุ่มตาราง"
              >
                {(
                  [
                    { id: 'status', label: 'แยกตามสถานะ', icon: 'fa-signal' },
                    { id: 'type', label: 'แยกตามประเภท', icon: 'fa-tags' },
                    { id: 'org', label: 'แยกตามสังกัด', icon: 'fa-sitemap' },
                  ] as const
                ).map((mode) => {
                  const active = groupMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setGroupMode(mode.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition inline-flex items-center gap-1.5 ${
                        active
                          ? 'bg-[#6D28D9] text-white shadow-xs'
                          : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-[#3B2D66]/60'
                      }`}
                    >
                      <i className={`fa-solid ${mode.icon} text-[11px]`} />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              <select
                aria-label="เรียงลำดับ"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="bma-input w-auto text-xs font-semibold"
              >
                <option value="status">เรียงตามสถานะเร่งด่วน</option>
                <option value="expiry">เรียงตามวันสิ้นอายุ</option>
                <option value="type">เรียงตามประเภท</option>
                <option value="code">เรียงตามรหัส (VH)</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="px-3 py-2 rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] text-xs font-bold text-[#6D28D9] dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-[#251C42] transition inline-flex items-center gap-1.5"
                >
                  <i className="fa-solid fa-rotate-left text-[11px]" />
                  <span>ล้างตัวกรอง</span>
                </button>
              )}
            </div>
          </div>

          {/* Cascading OrgHierarchyFilter (Lv2 -> Lv3 -> Lv4) */}
          <OrgHierarchyFilter
            orgUnits={orgUnits}
            value={orgFilter}
            onChange={setOrgFilter}
          />

          {/* Compact Vehicle Usage Type Filter (แบบ 1 / แบบ 2) */}
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
              <i className="fa-solid fa-car-rear mr-1 text-[#6D28D9] dark:text-violet-300" />
              ประเภทการใช้รถ:
            </span>
            <div
              className="inline-flex flex-wrap items-center rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-1 gap-1"
              role="group"
              aria-label="กรองตามประเภทการใช้รถ"
            >
              {(
                [
                  { id: 'ALL', label: 'ทั้งหมด' },
                  { id: 'POSITION', label: 'รถประจำตำแหน่ง (แบบ 1)' },
                  { id: 'CENTRAL', label: 'ส่วนกลาง/รถรับรอง (แบบ 2)' },
                ] as const
              ).map((opt) => {
                const active = usageTypeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setUsageTypeFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                      active
                        ? 'bg-[#6D28D9] text-white shadow-xs'
                        : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-[#3B2D66]/60'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 1: Vehicle Types Multi-Select Chips */}
          <div className="space-y-1.5 pt-1 border-t border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              ประเภทยานพาหนะ / ทรัพย์สิน (เลือกได้หลายประเภทพร้อมกัน):
            </div>
            <StatusTagChips
              options={typeChipOptions}
              activeIds={selectedTypeCodes}
              onChange={setSelectedTypeCodes}
            />
          </div>

          {/* Row 2: Operational Status Multi-Select Chips */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              สถานะการปฏิบัติงานของยานพาหนะ (เลือกได้หลายสถานะพร้อมกัน):
            </div>
            <StatusTagChips
              options={statusChipOptions}
              activeIds={selectedStatusCodes}
              onChange={handleStatusChipsChange}
            />
          </div>
        </div>
      </div>

      {/* Multi-Card Split Directory Tables */}
      {isLoading ? (
        <div className="bma-card p-10 text-center text-xs text-slate-400">
          <i className="fa-solid fa-spinner fa-spin mr-1.5" />
          กำลังโหลดทะเบียนยานพาหนะและทรัพย์สิน...
        </div>
      ) : tableSections.length === 0 ? (
        <div className="bma-card p-12 text-center text-sm text-slate-400">
          <i className="fa-solid fa-car-side text-2xl opacity-40 mb-2 block" />
          ไม่พบข้อมูลยานพาหนะตามเงื่อนไขที่เลือก
        </div>
      ) : (
        <div className="space-y-5">
          {tableSections.map((section) => (
            <section
              key={section.id}
              className="bma-card overflow-hidden"
              style={{ borderTop: `4px solid ${section.colorHex}` }}
            >
              <div className="px-5 py-3.5 border-b border-[#E4DCF5] dark:border-[#3B2D66] flex flex-wrap items-center justify-between gap-2 bg-[#FAF8FF]/80 dark:bg-[#251C42]/50">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: section.colorHex }}
                  />
                  <h3 className="font-extrabold text-sm text-slate-800 dark:text-white truncate">
                    {section.titlePrefix}: {section.label}
                  </h3>
                </div>
                <span
                  className="px-2.5 py-0.5 rounded-full text-xs font-extrabold text-white shrink-0"
                  style={{ backgroundColor: section.colorHex }}
                >
                  รวม {section.rows.length.toLocaleString()} รายการ
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="table-fixed w-full min-w-[860px] text-xs text-left">
                  <VehicleDirectoryColGroup />
                  <thead>
                    <tr className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-200 border-b border-[#E4DCF5] dark:border-[#3B2D66]">
                      <th className="p-3 text-center">#</th>
                      <th className="p-3">รหัส / รายการยานพาหนะและทรัพย์สิน</th>
                      <th className="p-3">ผู้ดูแล / ตำแหน่ง</th>
                      <th className="p-3">วันสิ้นอายุ</th>
                      <th className="p-3">สถานะ</th>
                      <th className="p-3 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-100/70 dark:divide-[#3B2D66]">
                    {section.rows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-slate-400">
                          ไม่มีข้อมูลในกลุ่ม "{section.label}" ตามเงื่อนไขที่ค้นหา
                        </td>
                      </tr>
                    ) : (
                      (() => {
                        let rowSeq = 0;
                        return section.subGroups.map((subGroup) => (
                          <Fragment key={`${section.id}::${subGroup.key}`}>
                            <tr className="bg-violet-50/80 dark:bg-[#251C42]/75 border-l-4 border-[#6D28D9]">
                              <td
                                colSpan={6}
                                className="px-4 py-2 font-bold text-xs text-[#5B21B6] dark:text-violet-300"
                              >
                                <i className={`fa-solid ${subGroup.icon} mr-1.5`} />
                                <span>{subGroup.label}</span>
                                <span className="ml-2 px-2 py-0.5 rounded-full bg-[#6D28D9]/15 dark:bg-violet-400/20 text-[11px] font-extrabold">
                                  ({subGroup.rows.length.toLocaleString()} รายการ)
                                </span>
                              </td>
                            </tr>
                            {subGroup.rows.map((v) => {
                              rowSeq += 1;
                              const st = v.computed_status_code || v.status_code;
                              const cat = resolveVehicleAssetCategory(v);
                              const isOther = cat === 'OTHER';
                              const linkedCount =
                                v.linked_vessels_count ?? v.linked_vessels?.length ?? 0;
                              const docUrl = isOther
                                ? v.license_doc_url || v.latest_file_url
                                : v.latest_file_url;
                              const posLevel = formatVehicleCaretakerPositionLevel(v);

                              return (
                                <tr
                                  key={v.id}
                                  onClick={() => setDetailVehicleId(v.id)}
                                  className="cursor-pointer hover:bg-violet-50/50 dark:hover:bg-[#251C42]/60 transition"
                                  title="คลิกเพื่อดูรายละเอียดและประวัติกิจกรรม"
                                >
                                  <td className="p-3 text-center font-mono text-slate-400">
                                    {rowSeq}
                                  </td>
                                  <td className="p-3">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                                        {v.vehicle_code}
                                      </span>
                                      <span className="font-bold text-sm text-slate-800 dark:text-white">
                                        {isOther ? v.asset_name || v.vehicle_label : v.vehicle_label}
                                      </span>
                                      {isOther && linkedCount > 0 && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                                          <i className="fa-solid fa-ship text-[9px]" />
                                          ผูกเรือ {linkedCount} ลำ
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                      {groupMode === 'status' && renderCategoryBadge(v)}
                                      {cat === 'CAR' && (
                                        <span
                                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                            v.vehicle_usage_type === 'POSITION'
                                              ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25'
                                              : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-400/30'
                                          }`}
                                        >
                                          <i
                                            className={`fa-solid ${
                                              v.vehicle_usage_type === 'POSITION'
                                                ? 'fa-user-tie'
                                                : 'fa-building'
                                            } text-[9px]`}
                                          />
                                          <span>
                                            {v.vehicle_usage_type === 'POSITION'
                                              ? 'รถประจำตำแหน่ง'
                                              : 'ส่วนกลาง/รถรับรอง'}
                                          </span>
                                        </span>
                                      )}
                                      {isOther ? (
                                        v.license_no && (
                                          <span className="font-mono">
                                            เลขที่ใบอนุญาต: {v.license_no}
                                          </span>
                                        )
                                      ) : cat === 'VESSEL' ? (
                                        v.vessel_license_no && (
                                          <span className="font-mono">
                                            ใบอนุญาตเรือ: {v.vessel_license_no}
                                          </span>
                                        )
                                      ) : (
                                        v.brand && (
                                          <span>
                                            {v.brand} {v.model || ''}
                                          </span>
                                        )
                                      )}
                                      {v.division_name && (
                                        <span className="text-slate-400">
                                          · {v.division_name}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-3">
                                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                      {v.caretaker_name || '-'}
                                    </p>
                                    {posLevel && (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        {posLevel}
                                      </p>
                                    )}
                                  </td>
                                  <td className="p-3 font-mono text-xs whitespace-nowrap">
                                    <div className="text-slate-700 dark:text-slate-200 font-semibold">
                                      {formatThaiDate(v.current_expiry_date)}
                                    </div>
                                    {v.days_until_expiry !== null &&
                                      !TERMINAL_STATUS_CODES.has(st) && (
                                        <div
                                          className={`text-[10px] font-bold mt-0.5 ${
                                            v.days_until_expiry < 0
                                              ? 'text-rose-600 dark:text-rose-400'
                                              : v.days_until_expiry <= settings.warningDaysBefore
                                                ? 'text-amber-600 dark:text-amber-400'
                                                : 'text-emerald-600 dark:text-emerald-400'
                                          }`}
                                        >
                                          {v.days_until_expiry < 0
                                            ? `เกินกำหนด ${Math.abs(v.days_until_expiry)} วัน`
                                            : v.days_until_expiry === 0
                                              ? 'ครบกำหนดวันนี้'
                                              : `คงเหลือ ${v.days_until_expiry} วัน`}
                                        </div>
                                      )}
                                  </td>
                                  <td className="p-3 whitespace-nowrap">
                                    <VehicleStatusBadge status={st} />
                                  </td>
                                  <td className="p-3 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          navigate('/activities', {
                                            state: { preselectedVehicleId: v.id },
                                          });
                                        }}
                                        title="บันทึกกิจกรรม"
                                        className="w-8 h-8 rounded-lg border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-xs transition"
                                      >
                                        <i className="fa-solid fa-clipboard-check" />
                                      </button>
                                      {docUrl && (
                                        <a
                                          href={docUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={(e) => e.stopPropagation()}
                                          title="เปิดเอกสารแนบล่าสุด"
                                          className="w-8 h-8 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs transition"
                                        >
                                          <i className="fa-solid fa-paperclip" />
                                        </a>
                                      )}
                                      {canManage && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenEdit(v);
                                            }}
                                            title="แก้ไขข้อมูล"
                                            className="w-8 h-8 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center text-xs transition"
                                          >
                                            <i className="fa-solid fa-pen" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleDelete(v);
                                            }}
                                            title="ลบข้อมูล"
                                            className="w-8 h-8 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center text-xs transition"
                                          >
                                            <i className="fa-solid fa-trash-can" />
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </Fragment>
                        ));
                      })()
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Modals */}
      <VehicleFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        editingVehicle={editingVehicle}
        vehicleTypes={vehicleTypes}
        existingProvinces={existingProvinces}
        existingBrands={existingBrands}
        existingModels={existingModels}
      />

      <VehicleDetailModal
        vehicle={detailVehicle}
        onClose={() => setDetailVehicleId(null)}
        canManage={canManage}
        onEdit={handleOpenEdit}
        onRecordActivity={(v) =>
          navigate('/activities', { state: { preselectedVehicleId: v.id } })
        }
      />
    </div>
  );
}
