import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { resolveVehicleAssetCategory } from '@/lib/reportUtils';
import { getTodayIsoBangkok } from '@/lib/thaiDate';
import {
  useAuthStore,
  isVehicleSuperAdmin,
  resolveEffectiveVehicleAdminScope,
} from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import { openForm12PrintTab } from '@/features/vehicle-print/vehiclePrintNavigation';
import { formatThaiDateShort, toThaiDigits } from '@/features/vehicle-print/vehiclePrintUtils';
import type {
  PortalOrgUnitRow,
  VehicleEnrichedRow,
  VehicleUsageType,
} from '@/types/vehicle.types';

function formatPriceText(price: number | null | undefined, useThaiNumerals: boolean): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '-';
  const formatted = price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return toThaiDigits(formatted, useThaiNumerals);
}

function buildPreviewRow(v: VehicleEnrichedRow, seq: number, useThaiNumerals: boolean) {
  const carName =
    [v.brand?.trim(), v.vehicle_type_name?.trim()].filter(Boolean).join(' ') ||
    v.vehicle_type_name?.trim() ||
    v.vehicle_label ||
    '-';

  const specParts: string[] = [];
  if (v.model?.trim()) specParts.push(v.model.trim());
  if (v.model_year) {
    const yearDisplay = v.model_year < 2400 ? v.model_year + 543 : v.model_year;
    specParts.push(`ปี ${yearDisplay}`);
  }
  if (v.engine_cc) {
    specParts.push(`${v.engine_cc.toLocaleString('en-US')} ซีซี`);
  }
  const specText = specParts.length > 0 ? specParts.join(' / ') : '-';

  const plateText =
    [v.license_plate?.trim(), v.province?.trim()].filter(Boolean).join(' ') ||
    v.vehicle_label ||
    '-';

  const orgParts = [
    v.department_name?.trim() || v.office_name?.trim(),
    v.division_name?.trim(),
  ].filter(Boolean);
  const orgText = orgParts.length > 0 ? orgParts.join(' ') : '-';

  return {
    id: v.id,
    seq: toThaiDigits(seq, useThaiNumerals),
    carName: toThaiDigits(carName, useThaiNumerals),
    specText: toThaiDigits(specText, useThaiNumerals),
    plateText: toThaiDigits(plateText, useThaiNumerals),
    orgText: toThaiDigits(orgText, useThaiNumerals),
    priceText: formatPriceText(v.price, useThaiNumerals),
    acquisitionText: formatThaiDateShort(v.acquisition_date, useThaiNumerals),
    disposalText: formatThaiDateShort(v.disposal_date, useThaiNumerals),
    remarksText: toThaiDigits(v.remarks?.trim() || '-', useThaiNumerals),
  };
}

export function ReportForm12Page() {
  const showToast = useUiStore((s) => s.showToast);
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);
  const adminScope = isSuper ? null : resolveEffectiveVehicleAdminScope(user, appPermission);
  const isLv2Locked = adminScope?.scope_level_no === 2;
  const isLv3Locked = adminScope?.scope_level_no === 3;

  const { settings } = useAppSettings(true);

  const [usageType, setUsageType] = useState<VehicleUsageType>('POSITION');
  const [selectedDeptId, setSelectedDeptId] = useState<string>(() =>
    isLv3Locked && adminScope?.org_unit_id ? adminScope.org_unit_id : ''
  );
  const [includeOtherAssets, setIncludeOtherAssets] = useState(false);
  const [useThaiNumerals, setUseThaiNumerals] = useState(true);
  const [search, setSearch] = useState('');

  // Keep Lv3 Dept Admin locked to their assigned department
  useEffect(() => {
    if (isLv3Locked && adminScope?.org_unit_id) {
      setSelectedDeptId(adminScope.org_unit_id);
    }
  }, [isLv3Locked, adminScope?.org_unit_id]);

  const { data: vehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
  });

  const { data: orgUnits = [], isLoading: loadingOrgUnits } = useQuery({
    queryKey: QUERY_KEYS.portalOrgUnits,
    queryFn: portalDirectoryService.listOrgUnits,
    staleTime: 5 * 60_000,
  });

  const officeNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of orgUnits) {
      if (u.level_no === 2) {
        map.set(u.id, u.name_th);
      }
    }
    return map;
  }, [orgUnits]);

  // Filter org units strictly to level_no === 3 (ส่วน/ฝ่าย) respecting admin scope
  const departmentOptions = useMemo<PortalOrgUnitRow[]>(() => {
    const lv3Units = orgUnits.filter((u) => u.level_no === 3 && u.is_active !== false);

    let scoped = lv3Units;
    if (isLv3Locked && adminScope?.org_unit_id) {
      scoped = lv3Units.filter((u) => u.id === adminScope.org_unit_id);
    } else if (isLv2Locked && adminScope?.org_unit_id) {
      scoped = lv3Units.filter((u) => u.parent_id === adminScope.org_unit_id);
    }

    return [...scoped].sort((a, b) => {
      const ord = (a.sort_order ?? 9999) - (b.sort_order ?? 9999);
      if (ord !== 0) return ord;
      return a.name_th.localeCompare(b.name_th, 'th');
    });
  }, [orgUnits, isLv2Locked, isLv3Locked, adminScope?.org_unit_id]);

  const selectedDept = useMemo(
    () => departmentOptions.find((d) => d.id === selectedDeptId) ?? null,
    [departmentOptions, selectedDeptId]
  );

  // Scope + Asset Category + Search filter (before usageType split so both tab counts are accurate)
  const scopedBaseVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (!includeOtherAssets && resolveVehicleAssetCategory(v) !== 'CAR') {
        return false;
      }

      if (isLv3Locked && adminScope?.org_unit_id) {
        if (v.department_id !== adminScope.org_unit_id) return false;
      } else if (isLv2Locked && adminScope?.org_unit_id) {
        if (v.office_id !== adminScope.org_unit_id) return false;
        if (selectedDeptId && v.department_id !== selectedDeptId) return false;
      } else if (selectedDeptId) {
        if (v.department_id !== selectedDeptId) return false;
      }

      if (!q) return true;
      const hay = [
        v.vehicle_code,
        v.vehicle_label,
        v.license_plate,
        v.province,
        v.brand,
        v.model,
        v.vehicle_type_name,
        v.department_name,
        v.division_name,
        v.office_name,
        v.remarks,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    vehicles,
    includeOtherAssets,
    isLv2Locked,
    isLv3Locked,
    adminScope?.org_unit_id,
    selectedDeptId,
    search,
  ]);

  const positionVehicles = useMemo(
    () =>
      scopedBaseVehicles
        .filter((v) => (v.vehicle_usage_type || 'CENTRAL') === 'POSITION')
        .sort((a, b) => String(a.vehicle_code || '').localeCompare(String(b.vehicle_code || ''))),
    [scopedBaseVehicles]
  );

  const centralVehicles = useMemo(
    () =>
      scopedBaseVehicles
        .filter((v) => (v.vehicle_usage_type || 'CENTRAL') === 'CENTRAL')
        .sort((a, b) => String(a.vehicle_code || '').localeCompare(String(b.vehicle_code || ''))),
    [scopedBaseVehicles]
  );

  const filteredVehicles = usageType === 'POSITION' ? positionVehicles : centralVehicles;

  const totalPrice = useMemo(
    () =>
      filteredVehicles.reduce(
        (sum, v) => sum + (v.price !== null && Number.isFinite(Number(v.price)) ? Number(v.price) : 0),
        0
      ),
    [filteredVehicles]
  );

  const headerOrgText = useMemo(() => {
    const baseOrg = settings.reportHeaderOrg?.trim() || 'สำนักเทศกิจ';
    if (selectedDept?.name_th) {
      return `${baseOrg} · ${selectedDept.name_th}`;
    }
    if (isLv3Locked && adminScope?.org_unit_name) {
      return `${baseOrg} · ${adminScope.org_unit_name}`;
    }
    if (isLv2Locked && adminScope?.org_unit_name && adminScope.org_unit_name !== baseOrg) {
      return `${baseOrg} · ${adminScope.org_unit_name}`;
    }
    return baseOrg;
  }, [settings.reportHeaderOrg, selectedDept?.name_th, isLv2Locked, isLv3Locked, adminScope?.org_unit_name]);

  const previewRows = useMemo(
    () => filteredVehicles.map((v, idx) => buildPreviewRow(v, idx + 1, useThaiNumerals)),
    [filteredVehicles, useThaiNumerals]
  );

  const handleOpenPrint = () => {
    if (filteredVehicles.length === 0) {
      showToast('ไม่มีข้อมูลรถราชการสำหรับพิมพ์รายงานในเงื่อนไขที่เลือก', 'warning');
      return;
    }

    const win = openForm12PrintTab({
      usageType,
      vehicles: filteredVehicles,
      headerOrgText,
      departmentName:
        selectedDept?.name_th || (isLv3Locked ? adminScope?.org_unit_name || undefined : undefined),
      printedAtIso: getTodayIsoBangkok(),
    });
    if (!win) {
      showToast(
        'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตการเปิดแท็บใหม่เพื่อพิมพ์เอกสาร',
        'warning'
      );
    }
  };

  const formTagLabel = usageType === 'POSITION' ? 'แบบ ๑' : 'แบบ ๒';
  const formHeadingLabel =
    usageType === 'POSITION' ? 'ประเภทรถประจำตำแหน่ง' : 'ประเภทส่วนกลาง/รถรับรอง';

  return (
    <div className="space-y-5 pt-4">
      {/* Floating BMA Pastel Purple Gradient Header + Filter Card */}
      <div className="bma-card">
        <div className="-mt-6 mx-4 sm:mx-6 rounded-2xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#A78BFA] text-white p-4 sm:p-5 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-extrabold text-base sm:text-lg flex items-center gap-2">
              <i className="fa-solid fa-table-list text-[#F6DE51]" />
              <span>รายงานทะเบียนรถราชการ (แบบ ๑ และ แบบ ๒)</span>
            </h2>
            <p className="text-xs text-violet-100 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>แสดงตัวอย่างตารางราชการ 9 คอลัมน์ แบบเรียลไทม์ก่อนสั่งพิมพ์ A4 แนวนอน 300 DPI</span>
              <span className="opacity-60">·</span>
              <span className="font-bold text-[#F6DE51]">
                {filteredVehicles.length.toLocaleString()} รายการ
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={filteredVehicles.length === 0}
              onClick={handleOpenPrint}
              className="px-4 py-2 rounded-xl bg-white hover:bg-amber-50 text-[#4C1D95] border border-amber-300/80 text-xs font-extrabold shadow-sm transition inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <i className="fa-solid fa-print text-amber-600" />
              <span>พิมพ์รายงาน ({formTagLabel})</span>
            </button>
          </div>
        </div>

        {/* Controls Body */}
        <div className="p-5 space-y-4">
          {/* Form Toggle Tabs */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div
              className="inline-flex flex-wrap items-center rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-1.5 gap-1.5"
              role="tablist"
              aria-label="เลือกแบบฟอร์มทะเบียนรถราชการ"
            >
              <button
                type="button"
                role="tab"
                aria-selected={usageType === 'POSITION'}
                onClick={() => setUsageType('POSITION')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition inline-flex items-center gap-2 ${
                  usageType === 'POSITION'
                    ? 'bg-gradient-to-r from-[#5B21B6] to-[#7C3AED] text-white shadow-sm'
                    : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-[#3B2D66]/60'
                }`}
              >
                <i className="fa-solid fa-user-tie text-[11px]" />
                <span>แบบ ๑ — ประเภทรถประจำตำแหน่ง</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    usageType === 'POSITION'
                      ? 'bg-white/20 text-white'
                      : 'bg-violet-500/12 text-[#6D28D9] dark:text-violet-300'
                  }`}
                >
                  {positionVehicles.length.toLocaleString()}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={usageType === 'CENTRAL'}
                onClick={() => setUsageType('CENTRAL')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition inline-flex items-center gap-2 ${
                  usageType === 'CENTRAL'
                    ? 'bg-gradient-to-r from-[#5B21B6] to-[#7C3AED] text-white shadow-sm'
                    : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70 dark:hover:bg-[#3B2D66]/60'
                }`}
              >
                <i className="fa-solid fa-building text-[11px]" />
                <span>แบบ ๒ — ประเภทส่วนกลาง/รถรับรอง</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                    usageType === 'CENTRAL'
                      ? 'bg-white/20 text-white'
                      : 'bg-violet-500/12 text-[#6D28D9] dark:text-violet-300'
                  }`}
                >
                  {centralVehicles.length.toLocaleString()}
                </span>
              </button>
            </div>

            {/* Thai numerals & Asset Category Toggles */}
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeOtherAssets}
                  onChange={(e) => setIncludeOtherAssets(e.target.checked)}
                  className="rounded border-violet-300 text-[#6D28D9] focus:ring-[#7C3AED]"
                />
                <span>รวมเรือ / เสาผูกเรือ (อื่นๆ)</span>
              </label>

              <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useThaiNumerals}
                  onChange={(e) => setUseThaiNumerals(e.target.checked)}
                  className="rounded border-violet-300 text-[#6D28D9] focus:ring-[#7C3AED]"
                />
                <span>แสดงตัวเลขไทย (๑ ๒ ๓)</span>
              </label>
            </div>
          </div>

          {/* Level 3 Department Selector + Quick Search */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-[#E4DCF5]/70 dark:border-[#3B2D66]/70">
            <div className="md:col-span-6">
              <label htmlFor="form12-dept-select" className="bma-label flex items-center gap-1.5">
                <i className="fa-solid fa-sitemap text-[#6D28D9] dark:text-violet-300" />
                <span>ส่วน/ฝ่าย (ระดับ 3)</span>
                {isLv3Locked && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/12 text-[#6D28D9] dark:text-violet-300 font-bold">
                    ล็อกตามสิทธิ์ส่วน/ฝ่าย
                  </span>
                )}
                {isLv2Locked && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/12 text-sky-700 dark:text-sky-300 font-bold">
                    เฉพาะส่วน/ฝ่ายในสังกัดสำนักงาน
                  </span>
                )}
              </label>
              <select
                id="form12-dept-select"
                value={selectedDeptId}
                disabled={isLv3Locked || loadingOrgUnits}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="bma-input text-xs font-semibold disabled:opacity-75 disabled:cursor-not-allowed"
              >
                {!isLv3Locked && (
                  <option value="">
                    {isLv2Locked
                      ? `ทุกส่วน/ฝ่ายใน${adminScope?.org_unit_name || 'สังกัดสำนักงาน'}`
                      : 'ทุกส่วน/ฝ่าย (ทั้งหน่วยงาน)'}
                  </option>
                )}
                {departmentOptions.map((dept) => {
                  const parentName = dept.parent_id ? officeNameMap.get(dept.parent_id) : null;
                  const optionLabel =
                    isSuper && parentName ? `${dept.name_th} (${parentName})` : dept.name_th;
                  return (
                    <option key={dept.id} value={dept.id}>
                      {optionLabel}
                    </option>
                  );
                })}
                {isLv3Locked &&
                  selectedDeptId &&
                  !departmentOptions.some((d) => d.id === selectedDeptId) && (
                    <option value={selectedDeptId}>
                      {adminScope?.org_unit_name || 'ส่วน/ฝ่ายของท่าน'}
                    </option>
                  )}
              </select>
            </div>

            <div className="md:col-span-6">
              <label htmlFor="form12-search" className="bma-label">
                ค้นหาในตารางตัวอย่าง
              </label>
              <div className="relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                <input
                  id="form12-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ค้นหาหมายเลขทะเบียน, ยี่ห้อ/รุ่น, สังกัด, หมายเหตุ..."
                  className="bma-input pl-9 text-xs"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Official 9-Column Table Preview Card */}
      <div className="bma-card overflow-hidden">
        {/* Official Document Header Preview */}
        <div className="px-5 py-4 bg-[#FAF8FF] dark:bg-[#251C42]/60 border-b border-[#E4DCF5] dark:border-[#3B2D66]">
          <div className="flex items-start justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-violet-500/12 text-[#6D28D9] dark:text-violet-300 border border-violet-500/25">
              <i className="fa-solid fa-eye text-[10px]" />
              <span>ตัวอย่างก่อนพิมพ์ (Live Preview)</span>
            </span>
            <span className="text-sm font-extrabold text-slate-800 dark:text-white">
              {useThaiNumerals ? formTagLabel : usageType === 'POSITION' ? 'แบบ 1' : 'แบบ 2'}
            </span>
          </div>
          <div className="text-center mt-1 space-y-0.5">
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
              {formHeadingLabel}
            </h3>
            <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-violet-200">
              {toThaiDigits(`ทะเบียนรถของ ${headerOrgText}`, useThaiNumerals)}
            </p>
          </div>
        </div>

        {/* 9-Column Official Table */}
        {loadingVehicles ? (
          <div className="p-10 text-center text-xs text-slate-400">
            <i className="fa-solid fa-spinner fa-spin mr-1.5" />
            กำลังโหลดข้อมูลทะเบียนรถราชการ...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-xs border-collapse">
              <thead>
                <tr className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-100 border-b-2 border-[#C4B5FD] dark:border-[#4C3B80]">
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[68px]">
                    ลำดับที่
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[14%]">
                    ชื่อของรถ
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[15%]">
                    แบบ/รุ่นปี/ขนาด (ซีซี)
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[12%]">
                    หมายเลขทะเบียน
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[15%]">
                    สังกัดหน่วยงานใด
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[10%]">
                    ราคา
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[9%]">
                    วันได้มา
                  </th>
                  <th className="p-3 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[9%]">
                    วันจำหน่าย
                  </th>
                  <th className="p-3 text-center font-extrabold">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4DCF5] dark:divide-[#3B2D66]">
                {previewRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-10 text-center text-slate-400">
                      <i className="fa-solid fa-car-side text-2xl opacity-40 mb-2 block" />
                      ไม่พบข้อมูลรถราชการใน{formTagLabel} ({formHeadingLabel}) ตามเงื่อนไขที่เลือก
                    </td>
                  </tr>
                ) : (
                  previewRows.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-violet-50/50 dark:hover:bg-[#251C42]/50 transition"
                    >
                      <td className="p-2.5 text-center font-mono font-semibold text-slate-600 dark:text-slate-300 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.seq}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-100 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.carName}
                      </td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-200 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.specText}
                      </td>
                      <td className="p-2.5 text-center font-bold text-slate-900 dark:text-white border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.plateText}
                      </td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-200 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.orgText}
                      </td>
                      <td className="p-2.5 text-right font-mono font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.priceText}
                      </td>
                      <td className="p-2.5 text-center whitespace-nowrap text-slate-700 dark:text-slate-200 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.acquisitionText}
                      </td>
                      <td className="p-2.5 text-center whitespace-nowrap text-slate-700 dark:text-slate-200 border-r border-[#E4DCF5]/80 dark:border-[#3B2D66]">
                        {row.disposalText}
                      </td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-300">
                        {row.remarksText}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {previewRows.length > 0 && (
                <tfoot>
                  <tr className="bg-[#FAF8FF] dark:bg-[#251C42]/70 border-t-2 border-[#C4B5FD] dark:border-[#4C3B80] font-extrabold text-slate-800 dark:text-white">
                    <td colSpan={5} className="p-3 text-right border-r border-[#E4DCF5] dark:border-[#3B2D66]">
                      รวมทั้งสิ้น {toThaiDigits(previewRows.length.toLocaleString('en-US'), useThaiNumerals)} คัน · มูลค่ารวม
                    </td>
                    <td className="p-3 text-right font-mono whitespace-nowrap border-r border-[#E4DCF5] dark:border-[#3B2D66] text-[#5B21B6] dark:text-violet-300">
                      {formatPriceText(totalPrice, useThaiNumerals)}
                    </td>
                    <td colSpan={3} className="p-3 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      บาท
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default ReportForm12Page;
