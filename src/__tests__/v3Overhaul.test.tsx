/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgHierarchyFilter } from '@/components/common/OrgHierarchyFilter';
import { StatusTagChips } from '@/components/common/StatusTagChips';
import { useAuthStore } from '@/stores/useAuthStore';
import type { PortalOrgUnitRow } from '@/types/vehicle.types';

describe('Vehicle App v3.0 Overhaul — OrgHierarchyFilter & StatusTagChips Contracts', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.restoreAllMocks();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('OrgHierarchyFilter locks Lv2 for scoped Office Admin and isolates Lv3 departments strictly within that office (no Lv4)', () => {
    const prevAuth = useAuthStore.getState();
    useAuthStore.setState({
      user: { id: 'u-adm', role: 'USER', admin_scope: null },
      appPermission: {
        role_code: 'ADMIN',
        role_name_th: 'Admin',
        hierarchy_level: 50,
        admin_scope: { scope_level_no: 2, org_unit_id: 'off-1', org_unit_name: 'สำนักงาน ก.' },
      },
    });

    const orgUnits: PortalOrgUnitRow[] = [
      { id: 'off-1', level_no: 2, parent_id: null, name_th: 'สำนักงาน ก.', is_active: true },
      { id: 'off-2', level_no: 2, parent_id: null, name_th: 'สำนักงาน ข.', is_active: true },
      { id: 'dept-1', level_no: 3, parent_id: 'off-1', name_th: 'ฝ่าย 1 (ก)', is_active: true },
      { id: 'dept-2', level_no: 3, parent_id: 'off-2', name_th: 'ฝ่าย 2 (ข)', is_active: true },
      { id: 'div-1', level_no: 4, parent_id: 'dept-1', name_th: 'งาน ก-1', is_active: true },
      { id: 'div-2', level_no: 4, parent_id: 'dept-2', name_th: 'งาน ข-1', is_active: true },
    ];

    const onChange = vi.fn();
    try {
      act(() => {
        root.render(
          React.createElement(OrgHierarchyFilter, {
            orgUnits,
            value: { officeId: 'off-1', departmentId: '' },
            onChange,
          })
        );
      });

      const selects = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[];
      expect(selects.length).toBe(2);
      // Lv2 Office select is locked
      expect(selects[0].disabled).toBe(true);
      // Lv3 Department select is unlocked and MUST contain ฝ่าย 1 (ก) and MUST NOT leak ฝ่าย 2 (ข) from สำนักงาน ข.
      expect(selects[1].disabled).toBe(false);
      const deptOptionsText = Array.from(selects[1].options).map((o) => o.textContent || '');
      expect(deptOptionsText.some((t) => t.includes('ฝ่าย 1 (ก)'))).toBe(true);
      expect(deptOptionsText.some((t) => t.includes('ฝ่าย 2 (ข)'))).toBe(false);
      expect(deptOptionsText.some((t) => t.includes('งาน ก-1'))).toBe(false);
    } finally {
      act(() => {
        useAuthStore.setState({ user: prevAuth.user, appPermission: prevAuth.appPermission });
      });
    }
  });

  it('StatusTagChips renders distinct unchecked/checked FA icons and supports multi-select toggling', () => {
    const onChange = vi.fn();
    act(() => {
      root.render(
        React.createElement(StatusTagChips, {
          options: [
            { id: 'ALL', label: 'ทุกสถานะ', count: 7 },
            { id: 'NORMAL', label: 'ปกติ', count: 5, colorHex: '#10B981' },
            { id: 'EXPIRED', label: 'หมดอายุ', count: 2, colorHex: '#E11D48' },
          ],
          activeIds: ['EXPIRED'],
          onChange,
        })
      );
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    const normalBtn = buttons.find((b) => b.textContent?.includes('ปกติ')) as HTMLButtonElement;
    const expiredBtn = buttons.find((b) => b.textContent?.includes('หมดอายุ')) as HTMLButtonElement;
    expect(normalBtn.querySelector('i')?.className).toContain('fa-regular fa-square');
    expect(normalBtn.querySelector('i')?.className).not.toContain('fa-solid');
    expect(expiredBtn.querySelector('i')?.className).toContain('fa-solid fa-square-check');

    act(() => {
      normalBtn.click();
    });
    expect(onChange).toHaveBeenCalledWith(['EXPIRED', 'NORMAL']);
  });
});
