import { useEffect, useMemo } from 'react';
import {
  useAuthStore,
  isVehicleSuperAdmin,
  resolveEffectiveVehicleAdminScope,
} from '@/stores/useAuthStore';
import type { PortalOrgUnitRow } from '@/types/vehicle.types';

export interface OrgFilterState {
  officeId: string;
  departmentId: string;
  divisionId: string;
}

export interface OrgHierarchyFilterProps {
  orgUnits: PortalOrgUnitRow[];
  value: OrgFilterState;
  onChange: (next: OrgFilterState) => void;
  disabled?: boolean;
}

function compareOrgUnits(a: PortalOrgUnitRow, b: PortalOrgUnitRow): number {
  const orderDiff = (a.sort_order ?? 9999) - (b.sort_order ?? 9999);
  if (orderDiff !== 0) return orderDiff;
  return a.name_th.localeCompare(b.name_th, 'th');
}

/**
 * 3-Level Cascading Org Hierarchy Filter (Lv2 สำนักงาน/กอง -> Lv3 ส่วน/ฝ่าย -> Lv4 กลุ่มงาน)
 * - SUPERADMIN / APP_ADMIN: all 3 levels unlocked
 * - ADMIN Lv2 (สำนักงาน/กอง): locks Lv2, unlocks Lv3-4
 * - ADMIN Lv3 (ส่วน/ฝ่าย): locks Lv2-3, unlocks Lv4 (กลุ่มงาน)
 */
export function OrgHierarchyFilter({
  orgUnits,
  value,
  onChange,
  disabled = false,
}: OrgHierarchyFilterProps) {
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);

  const isSuper = isVehicleSuperAdmin(user, appPermission);
  const adminScope = isSuper ? null : resolveEffectiveVehicleAdminScope(user, appPermission);
  const isOfficeAdmin = Boolean(!isSuper && adminScope?.scope_level_no === 2);
  const isDepartmentAdmin = Boolean(!isSuper && adminScope?.scope_level_no === 3);

  const activeUnits = useMemo(
    () => orgUnits.filter((u) => u.is_active !== false).sort(compareOrgUnits),
    [orgUnits]
  );
  const byId = useMemo(() => new Map(activeUnits.map((u) => [u.id, u])), [activeUnits]);

  const offices = useMemo(
    () => activeUnits.filter((u) => u.level_no === 2),
    [activeUnits]
  );
  const departments = useMemo(
    () =>
      activeUnits.filter(
        (u) => u.level_no === 3 && (!value.officeId || u.parent_id === value.officeId)
      ),
    [activeUnits, value.officeId]
  );
  const departmentIdSet = useMemo(
    () => new Set(departments.map((d) => d.id)),
    [departments]
  );
  const divisions = useMemo(
    () =>
      activeUnits.filter((u) => {
        if (u.level_no !== 4) return false;
        if (value.departmentId) return u.parent_id === value.departmentId;
        if (value.officeId) return Boolean(u.parent_id && departmentIdSet.has(u.parent_id));
        return true;
      }),
    [activeUnits, value.departmentId, value.officeId, departmentIdSet]
  );

  // Enforce scoped Admin lock on mount / scope or orgUnits load
  useEffect(() => {
    if (!adminScope) return;

    if (isOfficeAdmin) {
      if (value.officeId !== adminScope.org_unit_id) {
        onChange({
          officeId: adminScope.org_unit_id,
          departmentId: '',
          divisionId: '',
        });
      }
    } else if (isDepartmentAdmin) {
      const dept = byId.get(adminScope.org_unit_id);
      const resolvedOfficeId =
        dept?.parent_id || adminScope.parent_office_id || value.officeId || '';
      if (
        value.departmentId !== adminScope.org_unit_id ||
        (resolvedOfficeId && value.officeId !== resolvedOfficeId)
      ) {
        onChange({
          officeId: resolvedOfficeId,
          departmentId: adminScope.org_unit_id,
          divisionId: value.divisionId,
        });
      }
    }
  }, [
    adminScope,
    isOfficeAdmin,
    isDepartmentAdmin,
    byId,
    value.officeId,
    value.departmentId,
    value.divisionId,
    onChange,
  ]);

  const lockLv2 = disabled || isOfficeAdmin || isDepartmentAdmin;
  const lockLv3 = disabled || isDepartmentAdmin;

  const missingScopedOffice =
    Boolean(value.officeId) && !offices.some((o) => o.id === value.officeId);
  const missingScopedDept =
    Boolean(value.departmentId) && !departments.some((d) => d.id === value.departmentId);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
          สำนักงาน/กอง (Lv2)
          {(isOfficeAdmin || isDepartmentAdmin) && (
            <i
              className="fa-solid fa-lock text-amber-500 ml-1"
              title="ล็อกตามขอบเขตสิทธิ์ผู้ดูแล"
            />
          )}
        </label>
        <select
          aria-label="สำนักงาน/กอง (Lv2)"
          value={value.officeId}
          disabled={lockLv2}
          onChange={(e) =>
            onChange({
              officeId: e.target.value,
              departmentId: '',
              divisionId: '',
            })
          }
          className="bma-input text-xs font-semibold"
        >
          <option value="">ทุกสำนักงาน/กอง</option>
          {missingScopedOffice && (
            <option value={value.officeId}>
              {isOfficeAdmin
                ? adminScope?.org_unit_name || 'สำนักงาน/กองตามสิทธิ์'
                : byId.get(value.officeId)?.name_th || 'สำนักงาน/กองตามสิทธิ์'}
            </option>
          )}
          {offices.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name_th}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
          ส่วน/ฝ่าย (Lv3)
          {isDepartmentAdmin && (
            <i
              className="fa-solid fa-lock text-violet-500 ml-1"
              title="ล็อกตามขอบเขตสิทธิ์ผู้ดูแล"
            />
          )}
        </label>
        <select
          aria-label="ส่วน/ฝ่าย (Lv3)"
          value={value.departmentId}
          disabled={lockLv3}
          onChange={(e) =>
            onChange({
              ...value,
              departmentId: e.target.value,
              divisionId: '',
            })
          }
          className="bma-input text-xs font-semibold"
        >
          <option value="">ทุกส่วน/ฝ่าย</option>
          {missingScopedDept && (
            <option value={value.departmentId}>
              {adminScope?.org_unit_name ||
                byId.get(value.departmentId)?.name_th ||
                'ส่วน/ฝ่ายตามสิทธิ์'}
            </option>
          )}
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name_th}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
          กลุ่มงาน (Lv4)
        </label>
        <select
          aria-label="กลุ่มงาน (Lv4)"
          value={value.divisionId}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              divisionId: e.target.value,
            })
          }
          className="bma-input text-xs font-semibold"
        >
          <option value="">ทุกกลุ่มงาน</option>
          {divisions.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name_th}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
