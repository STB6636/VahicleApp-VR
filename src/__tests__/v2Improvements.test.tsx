import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import {
  formatCaretakerName,
  formatCaretakerPositionLevel,
  formatCaretakerFullLabel,
} from '@/lib/caretakerFormatter';
import { QUERY_KEYS } from '@/lib/queryClient';
import { parseAppSettings } from '@/hooks/useAppSettings';
import { isValidGasExecUrl } from '@/services/driveBridgeService';
import { filterCaretakerCandidates } from '@/components/common/SmartCaretakerCombobox';
import { buildVehicleNotifications } from '@/components/common/NotificationBell';
import { PortalOnlyGuard } from '@/components/auth/PortalOnlyGuard';
import { SsoCallbackPage } from '@/pages/SsoCallbackPage';
import { PortalAccessBlockedPage } from '@/pages/PortalAccessBlockedPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { ActivityEditModal } from '@/components/activities/ActivityEditModal';
import { ActivityRecordModal } from '@/components/activities/ActivityRecordModal';
import { VehicleFormModal } from '@/components/vehicles/VehicleFormModal';
import {
  useAuthStore,
  getVehicleRoleLabel,
  getAdminScopeSummary,
} from '@/stores/useAuthStore';
import * as ssoAuthService from '@/services/ssoAuthService';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import type {
  PortalPersonnelDirectoryRow,
  VehicleActivityRow,
  VehicleEnrichedRow,
  VehicleTypeRow,
} from '@/types/vehicle.types';

async function flushPromises(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('v2.0 Improvements — Formatter, Zero-Hardcode, GAS URL, Notifications & 3-Role RBAC', () => {
  it('formats caretaker name and [position + level] cleanly without meaningless level tokens', () => {
    expect(
      formatCaretakerName({
        prefix_name: 'นาย',
        first_name: 'สมชาย',
        last_name: 'ใจดี',
      })
    ).toBe('นายสมชาย ใจดี');

    expect(
      formatCaretakerPositionLevel({
        position_name: 'พนักงานขับรถยนต์',
        position_level_name: 'ทักษะพิเศษ',
      })
    ).toBe('พนักงานขับรถยนต์ ทักษะพิเศษ');

    expect(
      formatCaretakerPositionLevel({
        position_name: 'พนักงานขับรถยนต์',
        position_level_name: 'ไม่มีระดับ',
      })
    ).toBe('พนักงานขับรถยนต์');

    expect(
      formatCaretakerFullLabel({
        full_name: 'นายสมชาย ใจดี',
        position_name: 'เจ้าพนักงานเทศกิจ',
        position_level_name: 'ชำนาญงาน',
      })
    ).toBe('นายสมชาย ใจดี, เจ้าพนักงานเทศกิจ ชำนาญงาน');
  });

  it('preserves space in position level for พนักงานเทศกิจ ส 2 and พนักงานขับรถยนต์ ส 2', () => {
    expect(
      formatCaretakerPositionLevel({
        position_name: 'พนักงานเทศกิจ',
        position_level_name: 'ส 2',
      })
    ).toBe('พนักงานเทศกิจ ส 2');

    expect(
      formatCaretakerPositionLevel({
        position_display: 'พนักงานเทศกิจ ส 2',
        position_name: 'พนักงานเทศกิจ',
        position_level_name: 'ส 2',
      })
    ).toBe('พนักงานเทศกิจ ส 2');

    expect(
      formatCaretakerPositionLevel({
        position_name: 'พนักงานขับรถยนต์',
        position_level_name: 'ส 2',
      })
    ).toBe('พนักงานขับรถยนต์ ส 2');

    expect(
      formatCaretakerFullLabel({
        full_name: 'นายสมศักดิ์ เทศกิจ',
        position_name: 'พนักงานเทศกิจ',
        position_level_name: 'ส 2',
      })
    ).toBe('นายสมศักดิ์ เทศกิจ, พนักงานเทศกิจ ส 2');

    expect(
      formatCaretakerFullLabel({
        full_name: 'นายมานะ ขับรถ',
        position_name: 'พนักงานขับรถยนต์',
        position_level_name: 'ส 2',
      })
    ).toBe('นายมานะ ขับรถ, พนักงานขับรถยนต์ ส 2');
  });

  it('provides maintenanceActivities query key scoped under activitiesAll prefix', () => {
    expect(QUERY_KEYS.maintenanceActivities()).toEqual([
      'vehicleapp',
      'activities',
      'maintenance',
      'all',
    ]);
    expect(QUERY_KEYS.maintenanceActivities('veh-1')).toEqual([
      'vehicleapp',
      'activities',
      'maintenance',
      'veh-1',
    ]);
  });

  it('excludes inactive personnel (allows_account_provision=false) and filters by Lv3 department', () => {
    const list: PortalPersonnelDirectoryRow[] = [
      {
        id: 'p1',
        full_name: 'นายขับ รถหนึ่ง',
        department_id: 'dept-1',
        office_id: 'off-1',
        position_name: 'พนักงานขับรถยนต์',
        allows_account_provision: true,
      },
      {
        id: 'p2',
        full_name: 'นายลาออก แล้ว',
        department_id: 'dept-1',
        office_id: 'off-1',
        position_name: 'พนักงานขับรถยนต์',
        allows_account_provision: false,
      },
      {
        id: 'p3',
        full_name: 'นางสาวธุรการ ฝ่ายหนึ่ง',
        department_id: 'dept-1',
        office_id: 'off-1',
        position_name: 'เจ้าพนักงานธุรการ',
        allows_account_provision: true,
      },
    ];

    const normal = filterCaretakerCandidates({
      personnel: list,
      departmentId: 'dept-1',
      defaultPosition: 'พนักงานขับรถยนต์',
      showAllInOrg: false,
    });
    expect(normal.map((p) => p.id)).toEqual(['p1']);

    const unlocked = filterCaretakerCandidates({
      personnel: list,
      departmentId: 'dept-1',
      defaultPosition: 'พนักงานขับรถยนต์',
      showAllInOrg: true,
    });
    expect(unlocked.map((p) => p.id)).toEqual(['p1', 'p3']);
  });

  it('validates strict Google Apps Script /exec URLs and parses zero-hardcode app_settings', () => {
    expect(isValidGasExecUrl('https://script.google.com/macros/s/AKfycbx12345/exec')).toBe(true);
    expect(isValidGasExecUrl('https://script.google.com/macros/s/AKfycbx12345/dev')).toBe(false);
    expect(isValidGasExecUrl('https://evil.example.com/exec')).toBe(false);

    const parsed = parseAppSettings([
      { key: 'warning_days_before', value: '60', description: '', setting_group: 'general', updated_at: '' },
      { key: 'max_file_mb', value: '99', description: '', setting_group: 'general', updated_at: '' },
      { key: 'default_province', value: 'นนทบุรี', description: '', setting_group: 'general', updated_at: '' },
      { key: 'dashboard_tracking_limit', value: '25', description: '', setting_group: 'general', updated_at: '' },
      { key: 'activities_page_size', value: '20', description: '', setting_group: 'general', updated_at: '' },
      { key: 'notify_maintenance_status', value: 'false', description: '', setting_group: 'general', updated_at: '' },
      { key: 'report_header_sub', value: 'สำนักงานตรวจและบังคับการ', description: '', setting_group: 'report', updated_at: '' },
    ]);

    expect(parsed.warningDaysBefore).toBe(60);
    expect(parsed.maxFileMb).toBe(15); // clamped to GAS Drive Bridge ceiling
    expect(parsed.defaultProvince).toBe('นนทบุรี');
    expect(parsed.dashboardTrackingLimit).toBe(25);
    expect(parsed.activitiesPageSize).toBe(20);
    expect(parsed.notifyMaintenanceStatus).toBe(false);
    expect(parsed.reportHeaderSub).toBe('สำนักงานตรวจและบังคับการ');
  });

  it('toggles MAINTENANCE notifications in buildVehicleNotifications based on notify_maintenance_status', () => {
    const maintVehicle = {
      id: 'v-m1',
      vehicle_code: 'VH0001',
      status_code: 'MAINTENANCE',
      computed_status_code: 'MAINTENANCE',
      current_expiry_date: '2027-06-01',
      vehicle_label: 'กท 1001',
      vehicle_type_name: 'รถยนต์',
    } as VehicleEnrichedRow;

    expect(buildVehicleNotifications([maintVehicle], new Set(), { includeMaintenance: false })).toHaveLength(0);
    expect(buildVehicleNotifications([maintVehicle], new Set(), { includeMaintenance: true })).toHaveLength(1);
  });

  it('produces clean 3-role labels and admin scope summaries for SuperAdmin, Admin Lv2/Lv3, and User', () => {
    expect(getVehicleRoleLabel({ id: '1', role: 'SUPERADMIN' }, null)).toBe('SuperAdmin');
    expect(
      getVehicleRoleLabel(
        { id: '2', role: 'ADMIN', admin_scope: { scope_level_no: 2, org_unit_id: 'off-1', org_unit_name: 'สำนักงานตรวจฯ' } },
        { role_code: 'ADMIN', role_name_th: 'Admin', hierarchy_level: 50 }
      )
    ).toBe('Admin (สำนักงาน/กอง)');
    expect(
      getAdminScopeSummary(
        { id: '3', role: 'ADMIN', admin_scope: { scope_level_no: 3, org_unit_id: 'dept-1', org_unit_name: 'ฝ่ายบริหารงานทั่วไป' } },
        { role_code: 'ADMIN', role_name_th: 'Admin', hierarchy_level: 50 }
      )
    ).toEqual({
      levelLabel: 'มุมมองส่วน/ฝ่าย (Lv3)',
      orgName: 'ฝ่ายบริหารงานทั่วไป',
      isUnassignedAdmin: false,
    });
    expect(getAdminScopeSummary({ id: '4', role: 'ADMIN', admin_scope: null }, null).isUnassignedAdmin).toBe(true);
  });
});

describe('v2.0 UI Flows — USER Role Block (Req 4.1) & 5-Tab SettingsPage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    useAuthStore.setState({
      hydrated: false,
      ssoVerified: false,
      user: null,
      personnel: null,
      appPermission: null,
      blockReason: null,
      blockMessage: null,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  function cleanup() {
    act(() => root.unmount());
    container.remove();
  }

  it('blocks USER role at PortalOnlyGuard and displays USER_ROLE_NOT_SUPPORTED on SsoCallbackPage', async () => {
    // 1. Direct guard check for hydrated USER session
    useAuthStore.getState().setSession({
      user: { id: 'u-regular', username: 'user1', role: 'USER' },
      personnel: { id: 'p-1', full_name: 'นายผู้ใช้ ทั่วไป' },
      appPermission: { role_code: 'USER', role_name_th: 'ผู้ใช้งานทั่วไป', hierarchy_level: 10 },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route path="/portal-required" element={<PortalAccessBlockedPage />} />
            <Route
              path="/dashboard"
              element={
                <PortalOnlyGuard>
                  <div>PROTECTED_ADMIN_DASHBOARD</div>
                </PortalOnlyGuard>
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    await flushPromises();
    expect(container.textContent).not.toContain('PROTECTED_ADMIN_DASHBOARD');

    // 2. SSO callback rejection for USER role
    vi.spyOn(ssoAuthService, 'exchangeSsoTokenAndSignIn').mockRejectedValueOnce(
      new ssoAuthService.PortalAuthBlockedError(
        'USER_ROLE_NOT_SUPPORTED',
        ssoAuthService.USER_ROLE_CLOSED_MESSAGE
      )
    );

    await act(async () => {
      root.render(
        <MemoryRouter key="sso-user-block" initialEntries={['/sso-callback?sso_token=USER_TOK']}>
          <Routes>
            <Route path="/sso-callback" element={<SsoCallbackPage />} />
            <Route path="/portal-required" element={<PortalAccessBlockedPage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await flushPromises();

    expect(useAuthStore.getState().blockReason).toBe('USER_ROLE_NOT_SUPPORTED');
    expect(container.textContent).toContain('ยังไม่เปิดให้สิทธิ์ระดับผู้ใช้งานทั่วไป (User) เข้าใช้งาน');
    cleanup();
  });

  it('renders 5-tab SettingsPage including Google Drive Bridge (/exec) and Vehicle Types CRUD/Reorder tabs', async () => {
    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue([
      { key: 'warning_days_before', value: '45', description: 'วันแจ้งเตือน', setting_group: 'general', updated_at: '' },
      { key: 'gas_drive_bridge_url', value: '', description: 'GAS URL', setting_group: 'storage', updated_at: '' },
      { key: 'activity_folder_id', value: '', description: 'Activity Folder', setting_group: 'storage', updated_at: '' },
      { key: 'vessel_license_folder_id', value: '', description: 'Vessel Folder', setting_group: 'storage', updated_at: '' },
    ]);
    vi.spyOn(vehicleService, 'getSchemaHealth').mockResolvedValue({
      schema: 'vehicleapp',
      healthy: true,
      vehicle_types_count: 4,
      vehicles_count: 0,
      activities_count: 0,
      settings_count: 15,
      checked_at: '2026-11-27T00:00:00Z',
    });
    vi.spyOn(vehicleService, 'listAllVehicleTypes').mockResolvedValue([
      {
        id: 'vt-1',
        code: 'CAR',
        name_th: 'รถยนต์',
        is_vessel: false,
        default_caretaker_position: 'พนักงานขับรถยนต์',
        icon_name: 'fa-car-side',
        sort_order: 1,
        is_active: true,
        is_default: true,
      },
      {
        id: 'vt-2',
        code: 'VESSEL',
        name_th: 'เรือ',
        is_vessel: true,
        default_caretaker_position: 'นายท้ายเรือ',
        icon_name: 'fa-ship',
        sort_order: 2,
        is_active: true,
        is_default: false,
      },
    ]);
    vi.spyOn(portalDirectoryService, 'listPositionNames').mockResolvedValue(['พนักงานขับรถยนต์', 'นายท้ายเรือ']);

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <SettingsPage />
        </QueryClientProvider>
      );
    });
    await flushPromises();

    // All 5 tabs visible
    expect(container.textContent).toContain('1. ตั้งค่าทั่วไป & แจ้งเตือน');
    expect(container.textContent).toContain('2. Google Drive Bridge');
    expect(container.textContent).toContain('3. ประเภทยานพาหนะ (Dropdown)');
    expect(container.textContent).toContain('4. สุขภาพฐานข้อมูล & Cron');
    expect(container.textContent).toContain('5. บันทึกการใช้งาน (Audit Logs)');

    // Switch to Google Drive Bridge tab -> shows /exec field & test button
    const driveTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Google Drive Bridge')
    );
    expect(driveTabBtn).toBeTruthy();
    await act(async () => {
      driveTabBtn!.click();
    });
    await flushPromises();
    expect(container.textContent).toContain('ลิงก์ Google Apps Script Web App (ลงท้ายด้วย /exec)');
    expect(container.textContent).toContain('ตรวจสอบการเชื่อมต่อ');

    // Switch to Vehicle Types tab -> shows CRUD & reorder buttons
    const typesTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ประเภทยานพาหนะ')
    );
    expect(typesTabBtn).toBeTruthy();
    await act(async () => {
      typesTabBtn!.click();
    });
    await flushPromises();
    expect(container.textContent).toContain('รถยนต์');
    expect(container.textContent).toContain('เรือ');
    expect(container.textContent).toContain('เพิ่มหลายรายการ');
    expect(container.querySelector('button[aria-label="เลื่อน เรือ ขึ้น"]')).toBeTruthy();

    cleanup();
  });

  it('renders maintenance repair items repeater and live total in ActivityEditModal', async () => {
    const maintActivity: VehicleActivityRow = {
      id: 'act-m1',
      activity_code: 'ACT0001',
      vehicle_id: 'v-1',
      activity_type: 'MAINTENANCE_SEND',
      activity_label_th: 'รายงานการซ่อมบำรุง (ส่งซ่อม)',
      document_no: 'บซ.01/2569',
      start_date: '2026-11-01',
      expiry_date: null,
      location: 'กองโรงงานช่างกล',
      details: 'ตรวจเช็คระยะ',
      file_url: null,
      file_name: null,
      odometer_km: 85000,
      repair_items: [
        { description: 'เปลี่ยนน้ำมันเครื่อง', amount: 1500.5 },
        { description: 'เปลี่ยนผ้าเบรก', amount: 2499.5 },
      ],
      repair_cost: 4000,
      remarks: 'ซ่อมตามรอบ',
      previous_status: 'NORMAL',
      new_status: 'MAINTENANCE',
      recorded_by_user_id: 'u-1',
      recorded_by_name: 'Admin',
      updated_by_user_id: null,
      updated_by_name: null,
      recorded_at: '2026-11-01T08:00:00Z',
      updated_at: '2026-11-01T08:00:00Z',
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <ActivityEditModal activity={maintActivity} onClose={() => {}} />
        </QueryClientProvider>
      );
    });
    await flushPromises();

    // ResponsiveModal renders via portal into document.body
    expect(document.body.textContent).toContain('เลขระยะทางเมื่อเข้าซ่อม (กม.)');
    expect(document.body.textContent).toContain('สถานที่ซ่อม');
    expect(document.body.textContent).toContain('รวมเป็นเงิน 4,000.00 บาท');

    // Removing all rows and saving clears repair_items to [] and repair_cost to null
    const updateSpy = vi.spyOn(vehicleService, 'updateActivity').mockResolvedValue(maintActivity);
    const delBtn1 = document.body.querySelector('button[aria-label="ลบรายการซ่อมแถวที่ 1"]') as HTMLButtonElement;
    await act(async () => {
      delBtn1.click();
    });
    const delBtnRemaining = document.body.querySelector('button[aria-label="ลบรายการซ่อมแถวที่ 1"]') as HTMLButtonElement;
    await act(async () => {
      delBtnRemaining.click();
    });
    expect(document.body.textContent).toContain('รวมเป็นเงิน 0.00 บาท');

    const form = document.getElementById('activity-edit-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();
    expect(updateSpy).toHaveBeenCalledWith(
      'act-m1',
      expect.objectContaining({
        odometer_km: 85000,
        repair_items: [],
        repair_cost: null,
        remarks: 'ซ่อมตามรอบ',
      })
    );

    cleanup();
  });

  it('rejects blank repair description with 0 amount in ActivityRecordModal and shows แบบ 6 label for MAINTENANCE_COMPLETE', async () => {
    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue([]);
    const recordSpy = vi.spyOn(vehicleService, 'recordActivity').mockResolvedValue({
      success: true,
      updated_count: 1,
      message: 'ok',
    });

    const carVehicle = {
      id: 'veh-car-1',
      vehicle_code: 'VH0001',
      vehicle_type_id: 'vt-car',
      vehicle_type_code: 'CAR',
      vehicle_type_name: 'รถยนต์',
      is_vessel: false,
      asset_category: 'CAR',
      vehicle_type_icon: 'fa-car-side',
      vehicle_usage_type: 'CENTRAL',
      license_plate: 'กท 1111',
      province: 'กรุงเทพมหานคร',
      vehicle_label: 'กท 1111 กรุงเทพมหานคร',
      current_expiry_date: '2027-09-30',
      status_code: 'NORMAL',
      computed_status_code: 'NORMAL',
      is_under_maintenance: false,
    } as VehicleEnrichedRow;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <ActivityRecordModal
            open={true}
            onClose={() => {}}
            vehicles={[carVehicle]}
            vehicleTypes={[]}
          />
        </QueryClientProvider>
      );
    });
    await flushPromises();

    // Switch to MAINTENANCE_SEND
    const selects = document.body.querySelectorAll('select');
    const activitySelect = selects[0] as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(activitySelect, 'MAINTENANCE_SEND');
      activitySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushPromises();

    // Select vehicle
    const vehicleSelect = document.body.querySelectorAll('select')[1] as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(vehicleSelect, 'veh-car-1');
      vehicleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Enter amount="0" with empty description -> must be rejected, NOT submitted as repair_cost=0
    const amtInput = document.body.querySelector('input[aria-label="ราคาแถวที่ 1 (บาท)"]') as HTMLInputElement;
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      inputSetter.call(amtInput, '0');
      amtInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const form = document.getElementById('activity-record-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(recordSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('กรุณาระบุรายละเอียดรายการซ่อม');

    // Fill valid description + amount -> submits cleanly
    const descInput = document.body.querySelector('input[aria-label="รายการซ่อมแถวที่ 1"]') as HTMLInputElement;
    await act(async () => {
      inputSetter.call(descInput, 'เปลี่ยนน้ำมันเครื่อง');
      descInput.dispatchEvent(new Event('input', { bubbles: true }));
      inputSetter.call(amtInput, '1250.50');
      amtInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('รวมเป็นเงิน 1,250.50 บาท');

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    expect(recordSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        activity_type: 'MAINTENANCE_SEND',
        repair_items: [{ description: 'เปลี่ยนน้ำมันเครื่อง', amount: 1250.5 }],
        repair_cost: 1250.5,
      })
    );

    // Switch to MAINTENANCE_COMPLETE -> shows วันตรวจรับในแบบ 6 label
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(activitySelect, 'MAINTENANCE_COMPLETE');
      activitySelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.body.textContent).toContain('วันที่ดำเนินการ (วันตรวจรับในแบบ 6)');

    cleanup();
  });

  it('shows vehicle_usage_type radio selector for CAR in VehicleFormModal and hides it for VESSEL', async () => {
    useAuthStore.getState().setSession({
      user: { id: 'u-sa', username: 'sa', role: 'SUPERADMIN' },
      personnel: { id: 'p-sa', full_name: 'Super Admin' },
      appPermission: { role_code: 'SUPERADMIN', role_name_th: 'ผู้ดูแลระบบสูงสุด', hierarchy_level: 100 },
    });
    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue([]);
    vi.spyOn(portalDirectoryService, 'listOrgUnits').mockResolvedValue([]);
    const createSpy = vi.spyOn(vehicleService, 'createVehicle').mockResolvedValue({
      id: 'new-v1',
      vehicle_code: 'VH0099',
    });

    const vehicleTypes: VehicleTypeRow[] = [
      {
        id: 'vt-car',
        code: 'CAR',
        name_th: 'รถยนต์',
        is_vessel: false,
        asset_category: 'CAR',
        default_caretaker_position: 'พนักงานขับรถยนต์',
        icon_name: 'fa-car-side',
        sort_order: 1,
        is_active: true,
        is_default: true,
      },
      {
        id: 'vt-vessel',
        code: 'VESSEL',
        name_th: 'เรือ',
        is_vessel: true,
        asset_category: 'VESSEL',
        default_caretaker_position: 'นายท้ายเรือ',
        icon_name: 'fa-ship',
        sort_order: 2,
        is_active: true,
        is_default: false,
      },
    ];

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <VehicleFormModal
            open={true}
            onClose={() => {}}
            editingVehicle={null}
            vehicleTypes={vehicleTypes}
            existingProvinces={['กรุงเทพมหานคร']}
          />
        </QueryClientProvider>
      );
    });
    await flushPromises();

    // Visible for CAR with neither radio pre-selected by default (blank & required on create)
    const posRadio = document.body.querySelector('input[type="radio"][value="POSITION"]') as HTMLInputElement;
    const cenRadio = document.body.querySelector('input[type="radio"][value="CENTRAL"]') as HTMLInputElement;
    expect(posRadio).toBeTruthy();
    expect(cenRadio).toBeTruthy();
    expect(posRadio.checked).toBe(false);
    expect(cenRadio.checked).toBe(false);

    // Select POSITION (แบบ 1)
    await act(async () => {
      posRadio.click();
    });
    expect(posRadio.checked).toBe(true);

    // Switch type to VESSEL -> usage type radio group is hidden
    const typeSelect = document.body.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(typeSelect, 'vt-vessel');
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(document.body.querySelector('input[type="radio"][value="POSITION"]')).toBeNull();
    expect(createSpy).not.toHaveBeenCalled();

    cleanup();
  });
});
