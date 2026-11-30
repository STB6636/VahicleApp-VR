import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Swal from 'sweetalert2';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ThemeProvider } from '@/contexts/ThemeContext';
import { SettingsPage } from '@/pages/SettingsPage';
import { isValidVehicleTypeCode, vehicleService } from '@/services/vehicleService';
import { driveBridgeService } from '@/services/driveBridgeService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import { useUiStore } from '@/stores/useUiStore';
import type { AppSettingRow, VehicleTypeRow } from '@/types/vehicle.types';

async function flushPromises(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  if (el instanceof HTMLSelectElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const VALID_GAS_URL_1 = 'https://script.google.com/macros/s/AKfycbxFirstValidBridge0000001/exec';
const VALID_GAS_URL_2 = 'https://script.google.com/macros/s/AKfycbxSecondValidBridge000002/exec';
const VALID_ACT_FOLDER = '1ActivityFolderId1234567890';
const VALID_VES_FOLDER = '1VesselFolderId9876543210';

const BASE_SETTINGS: AppSettingRow[] = [
  { key: 'app_display_name', value: 'ระบบต่อภาษีและใบอนุญาตยานพาหนะราชการ', description: 'ชื่อเว็บแอป', setting_group: 'general', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'default_theme', value: 'light', description: 'ธีมเริ่มต้น', setting_group: 'general', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'warning_days_before', value: '45', description: 'วันแจ้งเตือนล่วงหน้า', setting_group: 'general', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'max_file_mb', value: '10', description: 'ขนาดไฟล์สูงสุด', setting_group: 'general', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'gas_drive_bridge_url', value: VALID_GAS_URL_1, description: 'GAS URL', setting_group: 'storage', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'activity_folder_id', value: VALID_ACT_FOLDER, description: 'Activity Folder', setting_group: 'storage', updated_at: '2026-11-30T00:00:00Z' },
  { key: 'vessel_license_folder_id', value: VALID_VES_FOLDER, description: 'Vessel Folder', setting_group: 'storage', updated_at: '2026-11-30T00:00:00Z' },
];

const BASE_VEHICLE_TYPES: VehicleTypeRow[] = [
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
];

describe('v2.1 Settings Page Hardening (All 5 Tabs) & Vehicle Type Code Validation', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.restoreAllMocks();
    useUiStore.setState({ toasts: [] });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue(BASE_SETTINGS);
    vi.spyOn(vehicleService, 'listAllVehicleTypes').mockResolvedValue(BASE_VEHICLE_TYPES);
    vi.spyOn(vehicleService, 'getSchemaHealth').mockResolvedValue({
      schema: 'vehicleapp',
      healthy: true,
      vehicle_types_count: 1,
      vehicles_count: 5,
      activities_count: 12,
      settings_count: 15,
      checked_at: '2026-11-30T05:00:00Z',
    });
    vi.spyOn(vehicleService, 'getCronStatus').mockResolvedValue({
      installed: true,
      active: true,
      jobid: 1,
      jobname: 'vehicleapp_daily_refresh_statuses',
      schedule: '5 17 * * *',
    });
    vi.spyOn(vehicleService, 'listAuditLogs').mockResolvedValue([
      {
        id: 'log-1',
        actor_user_id: 'u-admin',
        actor_name: 'admin01',
        action: 'UPDATE_SETTINGS',
        entity_type: 'app_settings',
        entity_id: 'warning_days_before',
        payload: { old: '45', next: '60', nested: { ok: true } },
        created_at: '2026-11-30T05:10:00Z',
      },
    ]);
    vi.spyOn(portalDirectoryService, 'listPositionNames').mockResolvedValue(['พนักงานขับรถยนต์', 'นายท้ายเรือ']);
    vi.spyOn(Swal, 'fire').mockResolvedValue({ isConfirmed: true } as Awaited<ReturnType<typeof Swal.fire>>);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.documentElement.classList.remove('dark');
  });

  function cleanup() {
    // handled cleanly in afterEach so failed assertions never leak DOM across tests
  }

  function renderSettings() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return act(async () => {
      root.render(
        <QueryClientProvider client={qc}>
          <ThemeProvider>
            <SettingsPage />
          </ThemeProvider>
        </QueryClientProvider>
      );
    });
  }

  it('validates strict vehicle type codes (A-Z, 0-9, _)', () => {
    expect(isValidVehicleTypeCode('CAR')).toBe(true);
    expect(isValidVehicleTypeCode('BOAT_01')).toBe(true);
    expect(isValidVehicleTypeCode('TRUCK_2')).toBe(true);
    expect(isValidVehicleTypeCode('TRUCK-2')).toBe(false);
    expect(isValidVehicleTypeCode('รถยนต์')).toBe(false);
    expect(isValidVehicleTypeCode('MY CAR')).toBe(false);
    expect(isValidVehicleTypeCode('')).toBe(false);
    expect(isValidVehicleTypeCode('_CAR')).toBe(false);
  });

  it('Tab 1: blocks blank required text, normalizes "060" without sticky dirty state, handles refresh failure with warning toast, and supports discard', async () => {
    const updateSpy = vi.spyOn(vehicleService, 'updateSettings').mockResolvedValue();
    const refreshSpy = vi
      .spyOn(vehicleService, 'refreshVehicleStatuses')
      .mockRejectedValue(new Error('RPC timeout'));

    await renderSettings();
    await flushPromises();

    // 1. Blank required text field -> blocked
    const appNameInput = container.querySelector('#setting-app_display_name') as HTMLInputElement;
    expect(appNameInput).toBeTruthy();
    await act(async () => {
      setInputValue(appNameInput, '   ');
    });
    const saveBtn = container.querySelector('form button[type="submit"]') as HTMLButtonElement;
    expect(saveBtn).toBeTruthy();
    await act(async () => {
      saveBtn.click();
    });
    await flushPromises();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(useUiStore.getState().toasts.some((t) => t.variant === 'error')).toBe(true);

    // 2. Discard button resets dirty draft cleanly
    const discardBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ยกเลิกการแก้ไข')
    )!;
    await act(async () => {
      discardBtn.click();
    });
    expect(appNameInput.value).toBe('ระบบต่อภาษีและใบอนุญาตยานพาหนะราชการ');

    // 3. Edit warning_days_before to "060" -> saves normalized "60", catches refreshVehicleStatuses failure with warning toast, clears dirty state
    const warnInput = container.querySelector('#setting-warning_days_before') as HTMLInputElement;
    await act(async () => {
      setInputValue(warnInput, '060');
    });
    await act(async () => {
      saveBtn.click();
    });
    await flushPromises();

    expect(updateSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ key: 'warning_days_before', value: '60' }),
      ])
    );
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(warnInput.value).toBe('60');
    expect(useUiStore.getState().toasts.some((t) => t.variant === 'warning')).toBe(true);

    // 4. default_theme immediate apply toggles dark class on documentElement
    const themeSelect = container.querySelector('#setting-default_theme') as HTMLSelectElement;
    await act(async () => {
      setInputValue(themeSelect, 'dark');
    });
    await flushPromises();
    const applyThemeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('นำมาใช้กับหน้าจอนี้ทันที')
    )!;
    await act(async () => {
      applyThemeBtn.click();
    });
    await flushPromises();
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    cleanup();
  });

  it('Tab 2: persists drafts across tab switches, invalidates folder verify state on GAS URL edit, and runs Test All cleanly', async () => {
    const pingSpy = vi.spyOn(driveBridgeService, 'verifyBridgePing').mockResolvedValue({
      ok: true,
      message: 'เชื่อมต่อสำเร็จ (v2.1.0)',
    });
    const folderSpy = vi.spyOn(driveBridgeService, 'testFolderLink').mockResolvedValue({
      ok: true,
      folderId: VALID_ACT_FOLDER,
      folderName: 'โฟลเดอร์ทดสอบ',
      message: 'เชื่อมต่อโฟลเดอร์ "โฟลเดอร์ทดสอบ" สำเร็จ',
    });
    const updateSpy = vi.spyOn(vehicleService, 'updateSettings').mockResolvedValue();

    await renderSettings();
    await flushPromises();

    // Open Tab 2
    const driveTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2. Google Drive Bridge')
    )!;
    await act(async () => {
      driveTabBtn.click();
    });
    await flushPromises();

    // Click "ทดสอบทั้งหมด" -> calls ping + 2 folder tests
    const testAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ทดสอบทั้งหมด')
    )!;
    await act(async () => {
      testAllBtn.click();
    });
    await flushPromises();
    expect(pingSpy).toHaveBeenCalledTimes(1);
    expect(folderSpy).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('โฟลเดอร์ทดสอบ');

    // Change GAS URL -> invalidates folder verification states immediately
    const gasInput = container.querySelector('#drive-gas_drive_bridge_url') as HTMLInputElement;
    expect(gasInput).toBeTruthy();
    await act(async () => {
      setInputValue(gasInput, VALID_GAS_URL_2);
    });
    // Switch to Tab 1 and back to Tab 2 -> draft URL must STILL be VALID_GAS_URL_2 (not wiped)
    const generalTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('1. ตั้งค่าทั่วไป')
    )!;
    await act(async () => {
      generalTabBtn.click();
    });
    await act(async () => {
      driveTabBtn.click();
    });
    expect(
      (container.querySelector('#drive-gas_drive_bridge_url') as HTMLInputElement).value
    ).toBe(VALID_GAS_URL_2);

    // Attempt save without re-testing -> blocked because GAS URL changed & folder tests invalidated
    const saveDriveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('บันทึกตั้งค่า Google Drive Bridge')
    )!;
    await act(async () => {
      saveDriveBtn.click();
    });
    await flushPromises();
    expect(updateSpy).not.toHaveBeenCalled();

    // Re-test all -> now saving succeeds
    await act(async () => {
      testAllBtn.click();
    });
    await flushPromises();
    await act(async () => {
      saveDriveBtn.click();
    });
    await flushPromises();
    expect(updateSpy).toHaveBeenCalledTimes(1);

    cleanup();
  });

  it('Tab 3: protects the last active vehicle type from disable/delete and rejects half-filled batch rows', async () => {
    const toggleSpy = vi.spyOn(vehicleService, 'toggleVehicleTypeActive').mockResolvedValue();
    const deleteSpy = vi.spyOn(vehicleService, 'deleteVehicleType').mockResolvedValue();
    const batchSpy = vi.spyOn(vehicleService, 'saveVehicleTypesBatch').mockResolvedValue([]);

    await renderSettings();
    await flushPromises();

    const typesTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('3. ประเภทยานพาหนะ')
    )!;
    await act(async () => {
      typesTabBtn.click();
    });
    await flushPromises();

    // Only 1 active vehicle type exists -> clicking disable or delete must be blocked with warning toast
    const disableBtn = container.querySelector('button[title="ปิดใช้งาน"]') as HTMLButtonElement;
    const deleteBtn = container.querySelector('button[title="ลบ"]') as HTMLButtonElement;
    expect(disableBtn).toBeTruthy();
    expect(deleteBtn).toBeTruthy();

    await act(async () => {
      disableBtn.click();
    });
    await flushPromises();
    expect(toggleSpy).not.toHaveBeenCalled();
    expect(useUiStore.getState().toasts.some((t) => t.variant === 'error')).toBe(true);

    useUiStore.setState({ toasts: [] });
    await act(async () => {
      deleteBtn.click();
    });
    await flushPromises();
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(useUiStore.getState().toasts.some((t) => t.variant === 'error')).toBe(true);

    // Open Batch Add modal and submit half-filled row (code filled, name empty) -> rejected
    const batchBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('เพิ่มหลายรายการ')
    )!;
    await act(async () => {
      batchBtn.click();
    });
    await flushPromises();

    const codeInput = document.body.querySelector('input[placeholder="CODE เช่น VAN"]') as HTMLInputElement;
    expect(codeInput).toBeTruthy();
    await act(async () => {
      setInputValue(codeInput, 'VAN');
    });
    const submitBatchBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('บันทึกทั้งหมด')
    )!;
    await act(async () => {
      submitBatchBtn.click();
    });
    await flushPromises();
    expect(batchSpy).not.toHaveBeenCalled();
    expect(
      useUiStore.getState().toasts.some((t) => t.message.includes('กรุณากรอกให้ครบทั้งรหัส'))
    ).toBe(true);

    cleanup();
  });

  it('Tabs 4 & 5: shows checked_at in Health tab and opens Audit Log Payload JSON Inspector modal', async () => {
    await renderSettings();
    await flushPromises();

    // Tab 4: Health & Cron
    const healthTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('4. สุขภาพฐานข้อมูล')
    )!;
    await act(async () => {
      healthTabBtn.click();
    });
    await flushPromises();
    expect(container.textContent).toContain('ตรวจล่าสุด:');
    expect(container.textContent).toContain('Schema Healthy');

    // Tab 5: Audit Logs + JSON Inspector Modal
    const auditTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('5. บันทึกการใช้งาน')
    )!;
    await act(async () => {
      auditTabBtn.click();
    });
    await flushPromises();
    expect(container.textContent).toContain('แสดง 1 จาก 1 รายการ');

    const inspectBtn = container.querySelector(
      'button[title="ดูข้อมูล Payload เต็ม"]'
    ) as HTMLButtonElement;
    expect(inspectBtn).toBeTruthy();
    await act(async () => {
      inspectBtn.click();
    });
    await flushPromises();
    expect(document.body.textContent).toContain('รายละเอียด Audit Log');
    expect(document.body.textContent).toContain('warning_days_before');
    expect(document.body.textContent).toContain('"next": "60"');

    cleanup();
  });
});
