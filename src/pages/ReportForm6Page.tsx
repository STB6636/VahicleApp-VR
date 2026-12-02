import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
import { VehicleDirectoryColGroup } from '@/components/vehicles/VehicleDirectoryColGroup';
import { MaintenanceForm6Modal } from '@/components/reports/MaintenanceForm6Modal';
import { buildForm6Entries } from '@/features/vehicle-print/form6CanvasRenderer';
import { openForm6PrintTab } from '@/features/vehicle-print/vehiclePrintNavigation';
import {
  ALL_VEHICLE_STATUS_ORDER,
  TERMINAL_STATUS_CODES,
  VEHICLE_STATUS_MAP,
} from '@/lib/vehicleStatus';
import { resolveVehicleAssetCategory } from '@/lib/reportUtils';
import { formatThaiDate, getTodayIsoBangkok } from '@/lib/thaiDate';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import {
  useAuthStore,
  isVehicleSuperAdmin,
  resolveEffectiveVehicleAdminScope,
} from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import type {
  AssetCategory,
  VehicleActivityRow,
  VehicleEnrichedRow,
  VehicleStatusCode,
  VehicleUsageType,
} from '@/types/vehicle.types';

type SortKey = 'maintenance' | 'status' | 'type' | 'expiry' | 'code';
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

export function ReportForm6Page() {
  const showToast = useUiStore((s) => s.showToast);

  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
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
  const [selectedStatusCodes, setSelectedStatusCodes] = useState<VehicleStatusCode[]>([]);
  const [usageTypeFilter, setUsageTypeFilter] = useState<'ALL' | VehicleUsageType>('ALL');
  const [onlyWithMaintenance, setOnlyWithMaintenance] = useState(false);
  const [groupMode, setGroupMode] = useState<GroupMode>('status');
  const [sortBy, setSortBy] = useState<SortKey>('maintenance');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);

  const { data: vehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
  });

  // Strictly fetch ONLY MAINTENANCE_SEND & MAINTENANCE_COMPLETE activities
  const { data: maintenanceActivities = [], isLoading: loadingMaintenance } = useQuery({
    queryKey: QUERY_KEYS.maintenanceActivities(),
    queryFn: () => vehicleService.listMaintenanceActivities(),
  });

  const { data: vehicleTypes = [] } = useQuery({
    queryKey: QUERY_KEYS.vehicleTypes,
    queryFn: vehicleService.listVehicleTypes,
  });

  const { data: orgUnits = [] } = useQuery({
    queryKey: QUERY_KEYS.portalOrgUnits,
    queryFn: portalDirectoryService.listOrgUnits,
    staleTime: 5 * 60_000,
  });

  // Group maintenance activities by vehicle_id and compute Form 6 entry counts
  const maintenanceByVehicleId = useMemo(() => {
    const map = new Map<string, VehicleActivityRow[]>();
    for (const act of maintenanceActivities) {
      if (act.activity_type !== 'MAINTENANCE_SEND' && act.activity_type !== 'MAINTENANCE_COMPLETE') {
        continue;
      }
      if (!map.has(act.vehicle_id)) {
        map.set(act.vehicle_id, []);
      }
      map.get(act.vehicle_id)!.push(act);
    }
    return map;
  }, [maintenanceActivities]);

  const maintenanceCountByVehicleId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const [vid, acts] of maintenanceByVehicleId.entries()) {
      counts.set(vid, buildForm6Entries(acts).length);
    }
    return counts;
  }, [maintenanceByVehicleId]);

  const selectedVehicle = useMemo(
    () => (selectedVehicleId ? vehicles.find((v) => v.id === selectedVehicleId) ?? null : null),
    [vehicles, selectedVehicleId]
  );

  const selectedVehicleActivities = useMemo(
    () => (selectedVehicleId ? maintenanceByVehicleId.get(selectedVehicleId) ?? [] : []),
    [maintenanceByVehicleId, selectedVehicleId]
  );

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

  // Step 1: Filter by Search + OrgHierarchyFilter + VehicleUsageType + Maintenance-only toggle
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
      if (onlyWithMaintenance && (maintenanceCountByVehicleId.get(v.id) || 0) === 0) {
        return false;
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
  }, [
    vehicles,
    search,
    orgFilter,
    usageTypeFilter,
    onlyWithMaintenance,
    maintenanceCountByVehicleId,
  ]);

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

  const handleStatusChipsChange = (nextIds: string[]) => {
    const nextCodes = nextIds.filter((id): id is VehicleStatusCode =>
      ALL_VEHICLE_STATUS_ORDER.includes(id as VehicleStatusCode)
    );
    setSelectedStatusCodes(nextCodes);
  };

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
      if (sortBy === 'maintenance') {
        const ma = maintenanceCountByVehicleId.get(a.id) || 0;
        const mb = maintenanceCountByVehicleId.get(b.id) || 0;
        if (mb !== ma) return mb - ma;
      } else if (sortBy === 'status') {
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
  }, [
    searchAndOrgFiltered,
    selectedTypeCodes,
    selectedStatusCodes,
    sortBy,
    maintenanceCountByVehicleId,
  ]);

  const vehiclesWithMaintenanceCount = useMemo(
    () => vehicles.filter((v) => (maintenanceCountByVehicleId.get(v.id) || 0) > 0).length,
    [vehicles, maintenanceCountByVehicleId]
  );

  const totalMaintenanceEntries = useMemo(() => {
    let total = 0;
    for (const v of filtered) {
      total += maintenanceCountByVehicleId.get(v.id) || 0;
    }
    return total;
  }, [filtered, maintenanceCountByVehicleId]);

  // 3-Mode Split Directory Table Sections (100% matching VehiclesPage)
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
      onlyWithMaintenance ||
      hasUnlockedOrgFilter
  );

  const handleClearAllFilters = () => {
    setSearch('');
    setSelectedTypeCodes([]);
    setSelectedStatusCodes([]);
    setUsageTypeFilter('ALL');
    setOnlyWithMaintenance(false);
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

  const handleQuickPrint = (v: VehicleEnrichedRow) => {
    const acts = maintenanceByVehicleId.get(v.id) ?? [];
    const win = openForm6PrintTab(v.id, {
      vehicle: v,
      activities: acts,
      printedAtIso: getTodayIsoBangkok(),
    });
    if (!win) {
      showToast(
        'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตการเปิดแท็บใหม่เพื่อพิมพ์เอกสาร',
        'warning'
      );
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

  const isLoading = loadingVehicles || loadingMaintenance;

  return (
    <div className="space-y-5 pt-4">
      {/* Floating BMA Pastel Purple Gradient Header + Unified Filter Card */}
      <div className="bma-card">
        <div className="-mt-6 mx-4 sm:mx-6 rounded-2xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#A78BFA] text-white p-4 sm:p-5 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <i className="fa-solid fa-screwdriver-wrench text-[#F6DE51]" />
              <span>
                รายงานรายละเอียดการซ่อมบำรุง (แบบ ๖) — แสดง {filtered.length.toLocaleString()} รายการ
              </span>
            </h2>
            <p className="text-xs text-violet-100 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>คลิกเลือกยานพาหนะใดก็ได้เพื่อดูตารางรายละเอียดการซ่อมบำรุง (แบบ ๖) และสั่งพิมพ์ A4 แนวตั้ง 300 DPI</span>
              <span className="opacity-60">·</span>
              <span className="font-bold text-[#F6DE51]">
                มีประวัติซ่อม {vehiclesWithMaintenanceCount.toLocaleString()} /{' '}
                {vehicles.length.toLocaleString()} คัน (รวม {totalMaintenanceEntries.toLocaleString()} ครั้ง)
              </span>
            </p>
          </div>
        </div>

        {/* Unified Filter Body (matches VehiclesPage.tsx 100%) */}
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
                <option value="maintenance">เรียงตามจำนวนประวัติซ่อม (มาก → น้อย)</option>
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

          {/* Compact Vehicle Usage Type Filter + "เฉพาะคันที่มีประวัติซ่อมบำรุง" Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
            <div className="flex flex-wrap items-center gap-2">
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

            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] text-xs font-bold text-[#5B21B6] dark:text-violet-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyWithMaintenance}
                onChange={(e) => setOnlyWithMaintenance(e.target.checked)}
                className="rounded border-violet-300 text-[#6D28D9] focus:ring-[#7C3AED]"
              />
              <i className="fa-solid fa-wrench text-[11px]" />
              <span>เฉพาะคันที่มีประวัติซ่อมบำรุง</span>
            </label>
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

      {/* Multi-Card Split Directory Tables (100% symmetrical with VehiclesPage) */}
      {isLoading ? (
        <div className="bma-card p-10 text-center text-xs text-slate-400">
          <i className="fa-solid fa-spinner fa-spin mr-1.5" />
          กำลังโหลดข้อมูลยานพาหนะและประวัติการซ่อมบำรุง...
        </div>
      ) : tableSections.length === 0 ? (
        <div className="bma-card p-12 text-center text-sm text-slate-400">
          <i className="fa-solid fa-screwdriver-wrench text-2xl opacity-40 mb-2 block" />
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
                      <th className="p-3">รหัส / รายการยานพาหนะและประวัติซ่อมบำรุง</th>
                      <th className="p-3">ผู้ดูแล / ตำแหน่ง</th>
                      <th className="p-3">วันสิ้นอายุ</th>
                      <th className="p-3">สถานะ</th>
                      <th className="p-3 text-right">รายงานแบบ 6</th>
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
                              const posLevel = formatVehicleCaretakerPositionLevel(v);
                              const maintCount = maintenanceCountByVehicleId.get(v.id) || 0;

                              return (
                                <tr
                                  key={v.id}
                                  onClick={() => setSelectedVehicleId(v.id)}
                                  className="cursor-pointer hover:bg-violet-50/50 dark:hover:bg-[#251C42]/60 transition"
                                  title="คลิกเพื่อดูรายละเอียดการซ่อมบำรุง (แบบ ๖)"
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
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                          maintCount > 0
                                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30'
                                            : 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-400/25'
                                        }`}
                                      >
                                        <i className="fa-solid fa-wrench text-[9px]" />
                                        <span>ประวัติซ่อม {maintCount.toLocaleString()} ครั้ง</span>
                                      </span>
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
                                          setSelectedVehicleId(v.id);
                                        }}
                                        title="ดูรายละเอียดการซ่อมบำรุง (แบบ 6)"
                                        className="px-2.5 h-8 rounded-lg border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/20 text-[#6D28D9] dark:text-violet-300 inline-flex items-center gap-1 text-[11px] font-bold transition"
                                      >
                                        <i className="fa-solid fa-eye text-[10px]" />
                                        <span>แบบ 6</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleQuickPrint(v);
                                        }}
                                        title="พิมพ์แบบ 6 ทันที (A4 แนวตั้ง 300 DPI)"
                                        className="w-8 h-8 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center text-xs transition"
                                      >
                                        <i className="fa-solid fa-print" />
                                      </button>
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

      {/* แบบ ๖ Popup Modal */}
      <MaintenanceForm6Modal
        vehicle={selectedVehicle}
        activities={selectedVehicleActivities}
        isLoadingActivities={loadingMaintenance}
        onClose={() => setSelectedVehicleId(null)}
      />
    </div>
  );
}

export default ReportForm6Page;
