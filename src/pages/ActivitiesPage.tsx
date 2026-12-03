import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import { QUERY_KEYS } from '@/lib/queryClient';
import { ACTIVITY_TYPE_LIST, ACTIVITY_TYPE_MAP } from '@/lib/vehicleStatus';
import { formatConsolidatedOrg } from '@/lib/vehicleFormUtils';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import {
  OrgHierarchyFilter,
  type OrgFilterState,
} from '@/components/common/OrgHierarchyFilter';
import { StatusTagChips, type TagChipOption } from '@/components/common/StatusTagChips';
import { ActivityRecordModal } from '@/components/activities/ActivityRecordModal';
import { ActivityDetailModal } from '@/components/activities/ActivityDetailModal';
import { ActivityEditModal } from '@/components/activities/ActivityEditModal';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import {
  useAuthStore,
  isVehicleAdminOrAbove,
  isVehicleSuperAdmin,
  resolveEffectiveVehicleAdminScope,
} from '@/stores/useAuthStore';
import type {
  ActivityTypeCode,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';

type SortOrder = 'newest' | 'oldest';

const PAGE_SIZE_OPTIONS = [5, 10, 15, 20] as const;

const ACTIVITY_TYPE_COLORS: Record<ActivityTypeCode, string> = {
  TAX_RENEWAL: '#059669', // emerald
  MAINTENANCE_SEND: '#D97706', // amber
  MAINTENANCE_COMPLETE: '#0284C7', // sky
  DECOMMISSION: '#64748B', // slate
  DISPOSE: '#E11D48', // rose
  RESTORE_NORMAL: '#7C3AED', // violet
};

const ACTIVITY_TYPE_BADGE_CLASSES: Record<ActivityTypeCode, string> = {
  TAX_RENEWAL:
    'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  MAINTENANCE_SEND:
    'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  MAINTENANCE_COMPLETE:
    'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  DECOMMISSION:
    'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-400/35',
  DISPOSE:
    'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  RESTORE_NORMAL:
    'bg-violet-500/15 text-[#6D28D9] dark:text-violet-300 border-violet-500/30',
};

const VALID_ACTIVITY_TYPE_SET = new Set<string>(ACTIVITY_TYPE_LIST.map((t) => t.code));

function resolveVehicleDisplayLabel(
  v: VehicleEnrichedRow | undefined,
  fallbackId: string
): string {
  if (!v) return fallbackId;
  const isOther = v.asset_category === 'OTHER';
  const isVessel = v.asset_category === 'VESSEL' || v.is_vessel;
  if (isOther) return v.asset_name?.trim() || v.vehicle_label?.trim() || v.vehicle_code;
  if (isVessel) return v.vessel_name?.trim() || v.vehicle_label?.trim() || v.vehicle_code;
  const plateWithProvince = [v.license_plate?.trim(), v.province?.trim()]
    .filter(Boolean)
    .join(' ');
  return v.vehicle_label?.trim() || plateWithProvince || v.vehicle_code;
}

export function ActivitiesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
  const canEdit = isVehicleAdminOrAbove(user, appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);
  const adminScope = isSuper ? null : resolveEffectiveVehicleAdminScope(user, appPermission);

  const [search, setSearch] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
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
  const [selectedActivityTypes, setSelectedActivityTypes] = useState<ActivityTypeCode[]>([]);
  const [pageSize, setPageSize] = useState<number>(10);
  const [page, setPage] = useState<number>(1);

  const [recordOpen, setRecordOpen] = useState(false);
  const [preselectedVehicleId, setPreselectedVehicleId] = useState<string | null>(null);
  const [detailActivity, setDetailActivity] = useState<VehicleActivityRow | null>(null);
  const [editActivity, setEditActivity] = useState<VehicleActivityRow | null>(null);

  // Support navigation state from Dashboard / VehiclesPage / NotificationBell
  useEffect(() => {
    const state = location.state as {
      preselectedVehicleId?: string;
      openRecordModal?: boolean;
    } | null;
    if (state?.preselectedVehicleId) {
      setPreselectedVehicleId(state.preselectedVehicleId);
      setRecordOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    } else if (state?.openRecordModal) {
      setPreselectedVehicleId(null);
      setRecordOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.state, location.pathname, navigate]);

  const { data: activities = [], isLoading } = useQuery({
    queryKey: QUERY_KEYS.activities(undefined, 500),
    queryFn: () => vehicleService.listRecentActivities(500),
  });

  const { data: vehicles = [], isLoading: vehiclesLoading } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
  });

  const isTableLoading = isLoading || (vehiclesLoading && vehicles.length === 0);

  const { data: vehicleTypes = [] } = useQuery({
    queryKey: QUERY_KEYS.vehicleTypes,
    queryFn: vehicleService.listVehicleTypes,
  });

  const { data: orgUnits = [] } = useQuery({
    queryKey: QUERY_KEYS.portalOrgUnits,
    queryFn: portalDirectoryService.listOrgUnits,
    staleTime: 5 * 60_000,
  });

  const vehicleMap = useMemo(() => {
    const map = new Map<string, VehicleEnrichedRow>();
    for (const v of vehicles) map.set(v.id, v);
    return map;
  }, [vehicles]);

  // Reset page to 1 whenever any filter, sort, or pageSize changes
  useEffect(() => {
    setPage(1);
  }, [
    search,
    sortOrder,
    orgFilter.officeId,
    orgFilter.departmentId,
    orgFilter.divisionId,
    selectedActivityTypes,
    pageSize,
  ]);

  // Step 1: Filter by Search + OrgHierarchyFilter (for live chip counts)
  const searchAndOrgFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activities.filter((act) => {
      const v = vehicleMap.get(act.vehicle_id);
      if (orgFilter.officeId && v?.office_id !== orgFilter.officeId) return false;
      if (orgFilter.departmentId && v?.department_id !== orgFilter.departmentId) return false;
      if (orgFilter.divisionId && v?.division_id !== orgFilter.divisionId) return false;
      if (!q) return true;

      const hay = [
        act.activity_code,
        act.activity_label_th,
        act.document_no,
        act.location,
        act.details,
        act.remarks,
        act.recorded_by_name,
        act.updated_by_name,
        v?.vehicle_code,
        v?.vehicle_label,
        v?.license_plate,
        v?.province,
        v?.vessel_name,
        v?.asset_name,
        v?.vehicle_type_name,
        v?.office_name,
        v?.department_name,
        v?.division_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [activities, search, orgFilter, vehicleMap]);

  // Live counts for Activity Type StatusTagChips
  const activityTypeChipOptions = useMemo<TagChipOption[]>(() => {
    const countByType = new Map<ActivityTypeCode, number>();
    for (const act of searchAndOrgFiltered) {
      countByType.set(act.activity_type, (countByType.get(act.activity_type) || 0) + 1);
    }

    return [
      {
        id: 'ALL',
        label: 'ทุกประเภทกิจกรรม',
        count: searchAndOrgFiltered.length,
        colorHex: '#6D28D9',
        icon: 'fa-layer-group',
      },
      ...ACTIVITY_TYPE_LIST.map((t) => ({
        id: t.code,
        label: t.shortLabelTh,
        count: countByType.get(t.code) || 0,
        colorHex: ACTIVITY_TYPE_COLORS[t.code],
        icon: t.icon,
      })),
    ];
  }, [searchAndOrgFiltered]);

  // Step 2: Apply Activity Type chips + chronological sort
  const filtered = useMemo(() => {
    const typeSet = selectedActivityTypes.length > 0 ? new Set(selectedActivityTypes) : null;
    const list = typeSet
      ? searchAndOrgFiltered.filter((act) => typeSet.has(act.activity_type))
      : searchAndOrgFiltered;

    return [...list].sort((a, b) => {
      const ta = Date.parse(a.recorded_at || a.start_date || '') || 0;
      const tb = Date.parse(b.recorded_at || b.start_date || '') || 0;
      if (ta !== tb) {
        return sortOrder === 'newest' ? tb - ta : ta - tb;
      }
      return sortOrder === 'newest'
        ? String(b.activity_code || '').localeCompare(String(a.activity_code || ''))
        : String(a.activity_code || '').localeCompare(String(b.activity_code || ''));
    });
  }, [searchAndOrgFiltered, selectedActivityTypes, sortOrder]);

  // Header live breakdown summary chips
  const headerBreakdown = useMemo(() => {
    let taxRenewal = 0;
    let maintSend = 0;
    let maintComplete = 0;
    let decommissionOrDispose = 0;
    for (const act of filtered) {
      if (act.activity_type === 'TAX_RENEWAL') taxRenewal += 1;
      else if (act.activity_type === 'MAINTENANCE_SEND') maintSend += 1;
      else if (act.activity_type === 'MAINTENANCE_COMPLETE') maintComplete += 1;
      else if (act.activity_type === 'DECOMMISSION' || act.activity_type === 'DISPOSE') {
        decommissionOrDispose += 1;
      }
    }
    return { taxRenewal, maintSend, maintComplete, decommissionOrDispose };
  }, [filtered]);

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
      selectedActivityTypes.length > 0 ||
      sortOrder !== 'newest' ||
      hasUnlockedOrgFilter
  );

  const handleClearAllFilters = () => {
    setSearch('');
    setSelectedActivityTypes([]);
    setSortOrder('newest');
    setPage(1);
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

  const handleActivityTypeChipsChange = (nextIds: string[]) => {
    const nextCodes = nextIds.filter((id): id is ActivityTypeCode =>
      VALID_ACTIVITY_TYPE_SET.has(id)
    );
    setSelectedActivityTypes(nextCodes);
  };

  const activeDetailActivity = useMemo(
    () =>
      detailActivity
        ? activities.find((a) => a.id === detailActivity.id) ?? detailActivity
        : null,
    [activities, detailActivity]
  );

  // Pagination math
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startOffset = (safePage - 1) * pageSize;
  const paginated = useMemo(
    () => filtered.slice(startOffset, startOffset + pageSize),
    [filtered, startOffset, pageSize]
  );
  const rangeStart = filtered.length === 0 ? 0 : startOffset + 1;
  const rangeEnd = Math.min(startOffset + pageSize, filtered.length);

  return (
    <div className="space-y-5 pt-4">
      {/* Floating BMA Pastel Purple Gradient Header + Unified Filter Card */}
      <div className="bma-card">
        <div className="-mt-6 mx-4 sm:mx-6 rounded-2xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#A78BFA] text-white p-4 sm:p-5 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
                <i className="fa-solid fa-clipboard-check" />
                <span>บันทึกกิจกรรมยานพาหนะ</span>
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-white text-xs font-extrabold">
                แสดง {filtered.length.toLocaleString()} รายการ
              </span>
            </div>

            {/* Compact Activity Breakdown Summary Chips */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-white">
                <i className="fa-solid fa-file-circle-check text-emerald-200" />
                <span>ต่ออายุภาษี</span>
                <span className="font-mono font-extrabold">
                  {headerBreakdown.taxRenewal.toLocaleString()}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-white">
                <i className="fa-solid fa-screwdriver-wrench text-amber-200" />
                <span>ส่งซ่อม</span>
                <span className="font-mono font-extrabold">
                  {headerBreakdown.maintSend.toLocaleString()}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-white">
                <i className="fa-solid fa-circle-check text-sky-200" />
                <span>รายงานผลการซ่อม</span>
                <span className="font-mono font-extrabold">
                  {headerBreakdown.maintComplete.toLocaleString()}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 text-white">
                <i className="fa-solid fa-box-archive text-rose-200" />
                <span>ยุบสภาพ/จำหน่าย</span>
                <span className="font-mono font-extrabold">
                  {headerBreakdown.decommissionOrDispose.toLocaleString()}
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setPreselectedVehicleId(null);
                setRecordOpen(true);
              }}
              className="px-4 py-2 rounded-full bg-white text-[#5B21B6] hover:bg-violet-50 text-xs font-extrabold shadow-sm transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus" />
              <span>บันทึกกิจกรรมใหม่</span>
            </button>
          </div>
        </div>

        {/* Unified Filter Body */}
        <div className="p-5 space-y-4">
          {/* Search + Sort + Clear */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-xl">
              <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ค้นหาทะเบียน/ชื่อเรือ, รหัสกิจกรรม, เลขเอกสาร, รายละเอียด, สถานที่, ผู้บันทึก..."
                className="bma-input pl-9 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="เรียงลำดับกิจกรรม"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                className="bma-input w-auto text-xs font-semibold"
              >
                <option value="newest">ล่าสุดก่อน</option>
                <option value="oldest">เก่าสุดก่อน</option>
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleClearAllFilters}
                  className="px-3 py-2 rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] text-xs font-bold text-[#6D28D9] dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-[#251C42] transition inline-flex items-center gap-1.5 cursor-pointer"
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

          {/* Activity Type Multi-Select Chips */}
          <div className="space-y-1.5 pt-1 border-t border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              ประเภทกิจกรรม (เลือกได้หลายประเภทพร้อมกัน):
            </div>
            <StatusTagChips
              options={activityTypeChipOptions}
              activeIds={selectedActivityTypes}
              onChange={handleActivityTypeChipsChange}
            />
          </div>
        </div>
      </div>

      {/* Continuous Flat Activity History Table */}
      <div className="bma-card overflow-hidden">
        <div className="overflow-x-auto">
          {isTableLoading ? (
            <div className="py-12 text-center text-xs text-slate-400">
              <i className="fa-solid fa-spinner fa-spin mr-1.5" />
              กำลังโหลดประวัติกิจกรรม...
            </div>
          ) : paginated.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              <i className="fa-solid fa-clipboard-list text-2xl opacity-40 mb-2 block" />
              ไม่พบประวัติการทำรายการตามเงื่อนไขที่เลือก
            </div>
          ) : (
            <table className="w-full min-w-[920px] text-xs text-left">
              <thead>
                <tr className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-200 border-b border-[#E4DCF5] dark:border-[#3B2D66]">
                  <th className="p-3 text-center w-12">#</th>
                  <th className="p-3 w-40">วันที่ / รหัส</th>
                  <th className="p-3">ยานพาหนะ / สังกัด</th>
                  <th className="p-3">ประเภทกิจกรรม / เอกสาร</th>
                  <th className="p-3">รายละเอียด / ค่าซ่อม</th>
                  <th className="p-3 whitespace-nowrap">สถานะใหม่</th>
                  <th className="p-3 text-right w-24">จัดการ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-violet-100/70 dark:divide-[#3B2D66]">
                {paginated.map((act, idx) => {
                  const v = vehicleMap.get(act.vehicle_id);
                  const rowNum = startOffset + idx + 1;
                  const typeMeta = ACTIVITY_TYPE_MAP[act.activity_type];
                  const badgeCls =
                    ACTIVITY_TYPE_BADGE_CLASSES[act.activity_type] ??
                    ACTIVITY_TYPE_BADGE_CLASSES.RESTORE_NORMAL;
                  const vehicleLabel = resolveVehicleDisplayLabel(v, act.vehicle_id);
                  const orgLabel = formatConsolidatedOrg(v);

                  return (
                    <tr
                      key={act.id}
                      onClick={() => setDetailActivity(act)}
                      title="คลิกเพื่อดูรายละเอียดกิจกรรม"
                      className="cursor-pointer hover:bg-violet-50/60 dark:hover:bg-[#2E2252]/60 transition-colors"
                    >
                      <td className="p-3 text-center font-mono text-slate-400">
                        {rowNum}
                      </td>

                      <td className="p-3 whitespace-nowrap">
                        <p className="font-bold text-slate-800 dark:text-white">
                          {formatThaiDate(act.start_date) || formatThaiDate(act.recorded_at) || '-'}
                        </p>
                        <p className="font-mono text-[11px] text-[#6D28D9] dark:text-violet-300 font-semibold mt-0.5">
                          {act.activity_code}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400 mt-0.5">
                          {formatThaiDateTime(act.recorded_at)}
                        </p>
                      </td>

                      <td className="p-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {v?.vehicle_type_name && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-violet-500/10 text-[#6D28D9] dark:text-violet-300 text-[10px] font-bold">
                              {v.vehicle_type_name}
                            </span>
                          )}
                          <span className="font-bold text-slate-800 dark:text-white">
                            {vehicleLabel}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                          {orgLabel}
                        </p>
                      </td>

                      <td className="p-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${badgeCls}`}
                        >
                          <i
                            className={`fa-solid ${typeMeta?.icon || 'fa-file-lines'} text-[10px]`}
                          />
                          <span>{typeMeta?.shortLabelTh || act.activity_label_th}</span>
                        </span>
                        <div className="mt-1 space-y-0.5">
                          {act.document_no && (
                            <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                              เอกสาร: {act.document_no}
                            </p>
                          )}
                          {act.expiry_date && (
                            <p className="text-[11px] text-[#6D28D9] dark:text-violet-300 font-semibold">
                              สิ้นอายุใหม่: {formatThaiDate(act.expiry_date)}
                            </p>
                          )}
                        </div>
                      </td>

                      <td className="p-3 max-w-[260px]">
                        {act.details?.trim() ? (
                          <p className="text-slate-700 dark:text-slate-200 line-clamp-2">
                            {act.details}
                          </p>
                        ) : act.location?.trim() ? (
                          <p className="text-slate-600 dark:text-slate-300 line-clamp-1">
                            <i className="fa-solid fa-location-dot mr-1 text-[#6D28D9] dark:text-violet-300 text-[10px]" />
                            {act.location}
                          </p>
                        ) : (
                          <p className="text-slate-400">-</p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {act.repair_cost != null && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-mono font-bold">
                              {Number(act.repair_cost).toLocaleString('th-TH', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}{' '}
                              บ.
                            </span>
                          )}
                          {act.odometer_km != null && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono">
                              {Number(act.odometer_km).toLocaleString('th-TH')} กม.
                            </span>
                          )}
                          <span className="text-slate-400">
                            โดย {act.recorded_by_name}
                          </span>
                        </div>
                      </td>

                      <td className="p-3 whitespace-nowrap">
                        {act.new_status ? <VehicleStatusBadge status={act.new_status} /> : '-'}
                      </td>

                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditActivity(act);
                              }}
                              title="แก้ไขข้อมูลประวัติ"
                              className="w-8 h-8 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center text-xs transition cursor-pointer"
                            >
                              <i className="fa-solid fa-pen" />
                            </button>
                          )}
                          {act.file_url && (
                            <a
                              href={act.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title="ดูไฟล์หลักฐาน"
                              className="w-8 h-8 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 flex items-center justify-center text-xs transition"
                            >
                              <i className="fa-solid fa-paperclip" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Always-Visible Pagination Footer when filtered.length > 0 */}
        {!isTableLoading && filtered.length > 0 && (
          <div className="px-4 py-3 border-t border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF]/70 dark:bg-[#251C42]/40 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-slate-600 dark:text-slate-300 font-medium">
              แสดง <strong>{rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()}</strong> จาก{' '}
              <strong>{filtered.length.toLocaleString()}</strong> รายการ
            </span>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <span>แสดงต่อหน้า:</span>
                <select
                  aria-label="จำนวนรายการต่อหน้า"
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="bma-input w-auto py-1 px-2.5 text-xs font-bold"
                >
                  {PAGE_SIZE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(Math.max(1, safePage - 1))}
                  className="bma-btn-outline py-1 px-3 text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  &laquo; ย้อนกลับ
                </button>
                <span className="font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  หน้า {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                  className="bma-btn-outline py-1 px-3 text-xs disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  ถัดไป &raquo;
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      <ActivityRecordModal
        open={recordOpen}
        onClose={() => {
          setRecordOpen(false);
          setPreselectedVehicleId(null);
        }}
        vehicles={vehicles}
        vehicleTypes={vehicleTypes}
        preselectedVehicleId={preselectedVehicleId}
      />

      <ActivityDetailModal
        activity={activeDetailActivity}
        vehicle={activeDetailActivity ? vehicleMap.get(activeDetailActivity.vehicle_id) : null}
        onClose={() => setDetailActivity(null)}
        canEdit={canEdit}
        onEdit={(act) => setEditActivity(act)}
      />

      <ActivityEditModal
        activity={editActivity}
        vehicle={editActivity ? vehicleMap.get(editActivity.vehicle_id) : null}
        onClose={() => setEditActivity(null)}
      />
    </div>
  );
}
