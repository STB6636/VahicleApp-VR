/**
 * @vitest-environment jsdom
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatConsolidatedOrg } from '@/lib/vehicleFormUtils';
import { SsoLoadingScreen } from '@/components/common/SsoLoadingScreen';
import { VehiclePhotoLightbox } from '@/components/vehicles/VehiclePhotoLightbox';
import { VehicleActivitiesAllModal } from '@/components/vehicles/VehicleActivitiesAllModal';
import { MaintenanceForm6Modal } from '@/components/reports/MaintenanceForm6Modal';
import { DashboardPage } from '@/pages/DashboardPage';
import { vehicleService } from '@/services/vehicleService';
import { buildVehicleActivitiesReportHtml } from '@/lib/printVehicleActivities';
import {
  buildForm6Entries,
  formatForm6Remarks,
} from '@/features/vehicle-print/form6CanvasRenderer';
import type { VehicleActivityRow, VehicleEnrichedRow } from '@/types/vehicle.types';

const MOCK_VEHICLE = {
  id: 'veh-1',
  vehicle_code: 'VH9999',
  vehicle_type_id: 'vt-1',
  vehicle_type_code: 'CAR',
  vehicle_type_name: 'รถยนต์',
  vehicle_type_sort_order: 1,
  is_vessel: false,
  asset_category: 'VEHICLE',
  license_plate: '1กข-8888',
  province: 'กรุงเทพมหานคร',
  vehicle_label: '1กข-8888 กรุงเทพมหานคร',
  office_name: 'สำนักงานตรวจและบังคับการ',
  department_name: 'ส่วนตรวจและบังคับการ 1',
  division_name: 'กลุ่มงานกิจการพิเศษ',
  caretaker_name: 'นายสมชาย ใจดี',
  caretaker_position_display: 'พนักงานขับรถยนต์ ส 2',
  computed_status_code: 'NORMAL',
  status_code: 'NORMAL',
  is_under_maintenance: false,
  photo_urls: ['https://example.com/photo-1.jpg'],
} as unknown as VehicleEnrichedRow;

function makeActivities(count: number): VehicleActivityRow[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `act-${idx + 1}`,
    activity_code: `ACT-${String(idx + 1).padStart(4, '0')}`,
    vehicle_id: 'veh-1',
    activity_type: 'TAX_RENEWAL',
    activity_label_th: 'ต่ออายุภาษีประจำปี',
    action_date: `2026-11-${String(Math.max(1, 28 - idx)).padStart(2, '0')}`,
    document_no: `DOC-${idx + 1}`,
    details: `รายละเอียดรายการที่ ${idx + 1}`,
    repair_cost: idx === 0 ? 1500 : null,
    repair_items: idx === 0 ? [{ description: 'เปลี่ยนน้ำมันเครื่อง', amount: 1500 }] : null,
    previous_status: 'EXPIRING_SOON',
    new_status: 'NORMAL',
    recorded_by_name: 'นายผู้บันทึก',
    recorded_at: '2026-12-01T10:00:00Z',
  })) as unknown as VehicleActivityRow[];
}

describe('Vehicle App v3.4 — Consolidated Org, Giant Swing Loading, Glass Lightbox & Activity Pagination/Print', () => {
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

  it('formatConsolidatedOrg formats [division + department + office], omits missing division, and deduplicates', () => {
    expect(
      formatConsolidatedOrg({
        division_name: 'กลุ่มงานกิจการพิเศษ',
        department_name: 'ส่วนตรวจและบังคับการ 1',
        office_name: 'สำนักงานตรวจและบังคับการ',
      })
    ).toBe('กลุ่มงานกิจการพิเศษ · ส่วนตรวจและบังคับการ 1 · สำนักงานตรวจและบังคับการ');

    expect(
      formatConsolidatedOrg({
        division_name: null,
        department_name: 'ฝ่ายบริหารงานทั่วไป',
        office_name: 'สำนักงานตรวจและบังคับการ',
      })
    ).toBe('ฝ่ายบริหารงานทั่วไป · สำนักงานตรวจและบังคับการ');

    expect(
      formatConsolidatedOrg({
        division_name: '   ',
        department_name: 'สำนักงานตรวจและบังคับการ',
        office_name: 'สำนักงานตรวจและบังคับการ',
      })
    ).toBe('สำนักงานตรวจและบังคับการ');

    expect(formatConsolidatedOrg({})).toBe('-');
  });

  it('SsoLoadingScreen renders BMA pastel Giant Swing canvas, "กำลังเชื่อมต่อ", and animated loading dots', () => {
    act(() => {
      root.render(React.createElement(SsoLoadingScreen));
    });

    expect(container.textContent).toContain('กำลังเชื่อมต่อ');
    expect(container.textContent).not.toContain('กำลังเชื่อมต่อ Portal SSO-VR');
    expect(container.querySelector('.bma-pastel-giant-swing-canvas')).not.toBeNull();
    expect(container.querySelectorAll('.bma-loading-dot').length).toBe(3);
  });

  it('VehiclePhotoLightbox uses dark frosted glass overlay and closes cleanly on Escape', () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        React.createElement(VehiclePhotoLightbox, {
          photos: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
          initialIndex: 0,
          vehicleTitle: 'รถยนต์ 1กข-8888 กรุงเทพมหานคร',
          onClose,
        })
      );
    });

    const overlay = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.className).toContain('bg-black/55');
    expect(overlay.className).toContain('backdrop-blur-xl');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('VehicleActivitiesAllModal paginates with [5, 10, 15], navigates Prev/Next, and triggers Print Report', () => {
    const onPrintReport = vi.fn();
    const activities = makeActivities(12);

    act(() => {
      root.render(
        React.createElement(VehicleActivitiesAllModal, {
          open: true,
          onClose: vi.fn(),
          vehicle: MOCK_VEHICLE,
          activities,
          onPrintReport,
        })
      );
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('แสดง 1–5 จาก 12 รายการ');

    // Click next page -> 6–10
    const nextBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ถัดไป')
    ) as HTMLButtonElement;
    expect(nextBtn).toBeTruthy();
    act(() => {
      nextBtn.click();
    });
    expect(dialog.textContent).toContain('แสดง 6–10 จาก 12 รายการ');

    // Switch page size to 10 via segmented pill buttons -> resets to page 1 (1–10)
    const sizeGroup = dialog.querySelector('[role="group"][aria-label="จำนวนรายการต่อหน้า"]') as HTMLElement;
    expect(sizeGroup).not.toBeNull();
    const sizeBtns = Array.from(sizeGroup.querySelectorAll('button'));
    expect(sizeBtns.map((b) => b.textContent?.trim())).toEqual(['5', '10', '15']);
    const btn10 = sizeBtns.find((b) => b.textContent?.trim() === '10') as HTMLButtonElement;
    act(() => {
      btn10.click();
    });
    expect(dialog.textContent).toContain('แสดง 1–10 จาก 12 รายการ');

    // Click print report button
    const printBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('พิมพ์รายงานกิจกรรม')
    ) as HTMLButtonElement;
    expect(printBtn).toBeTruthy();
    act(() => {
      printBtn.click();
    });
    expect(onPrintReport).toHaveBeenCalledTimes(1);
  });

  it('buildVehicleActivitiesReportHtml escapes XSS, omits vehicle_code, and renders consolidated org + repair total', () => {
    const acts = makeActivities(2);
    acts[0].details = '<script>alert(1)</script>เปลี่ยนถ่ายน้ำมัน';
    const html = buildVehicleActivitiesReportHtml({
      vehicle: MOCK_VEHICLE,
      activities: acts,
      reportHeaderOrg: 'สำนักเทศกิจ',
      reportHeaderSub: 'สำนักงานตรวจและบังคับการ',
    });

    expect(html).not.toContain('VH9999');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('กลุ่มงานกิจการพิเศษ · ส่วนตรวจและบังคับการ 1 · สำนักงานตรวจและบังคับการ');
    expect(html).toContain('1,500.00');
  });
});

function makeMaintActivity(
  overrides: Partial<VehicleActivityRow> & Pick<VehicleActivityRow, 'id' | 'activity_type'>
): VehicleActivityRow {
  return {
    activity_code: `ACT-${overrides.id}`,
    vehicle_id: 'veh-1',
    activity_label_th:
      overrides.activity_type === 'MAINTENANCE_SEND' ? 'ส่งซ่อมบำรุง' : 'ซ่อมบำรุงเสร็จสิ้น',
    start_date: '2026-11-10',
    end_date: null,
    odometer_km: 12000,
    location: 'อู่กลาง',
    document_no: null,
    details: null,
    remarks: null,
    repair_cost: null,
    repair_items: null,
    previous_status: 'NORMAL',
    new_status: overrides.activity_type === 'MAINTENANCE_SEND' ? 'MAINTENANCE' : 'NORMAL',
    recorded_by_name: 'นายผู้บันทึก',
    recorded_at: '2026-11-10T09:00:00Z',
    ...overrides,
  } as unknown as VehicleActivityRow;
}

describe('Vehicle App v3.5 — Form 6 Structured Remarks & Transparent Agency Logo on Loading Screen', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalLocalStorageDescriptor: PropertyDescriptor | undefined;
  let storageMap: Map<string, string>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    storageMap = new Map<string, string>();
    originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        get length() {
          return storageMap.size;
        },
      },
    });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(window, 'localStorage', originalLocalStorageDescriptor);
    }
    vi.restoreAllMocks();
  });

  it('formatForm6Remarks & buildForm6Entries handle all 5 structured remark cases cleanly', () => {
    // 1. Send-only with both remarks and details
    const sendBoth = makeMaintActivity({
      id: 's1',
      activity_type: 'MAINTENANCE_SEND',
      start_date: '2026-11-01',
      remarks: 'แจ้งซ่อมด่วน',
      details: 'เบรกมีเสียงดัง',
      document_no: 'DOC-001',
    });
    expect(formatForm6Remarks(sendBoth, null)).toBe(
      'กรณีส่งซ่อม\n- แจ้งซ่อมด่วน\n- เบรกมีเสียงดัง'
    );
    expect(buildForm6Entries([sendBoth])[0].remarks).toBe(
      'กรณีส่งซ่อม\n- แจ้งซ่อมด่วน\n- เบรกมีเสียงดัง'
    );

    // 2. Send-only partial (only details, blank remarks)
    const sendPartial = makeMaintActivity({
      id: 's2',
      activity_type: 'MAINTENANCE_SEND',
      start_date: '2026-11-02',
      remarks: '   ',
      details: 'ตรวจเช็คระยะ 10,000 กม.',
    });
    expect(formatForm6Remarks(sendPartial, null)).toBe(
      'กรณีส่งซ่อม\n- ตรวจเช็คระยะ 10,000 กม.'
    );
    expect(buildForm6Entries([sendPartial])[0].remarks).toBe(
      'กรณีส่งซ่อม\n- ตรวจเช็คระยะ 10,000 กม.'
    );

    // 3. Paired send + complete with all 4 fields
    const completeBoth = makeMaintActivity({
      id: 'c1',
      activity_type: 'MAINTENANCE_COMPLETE',
      start_date: '2026-11-05',
      remarks: 'ทดสอบวิ่งแล้วปกติ',
      details: 'เปลี่ยนผ้าเบรกหน้า 1 ชุด',
      document_no: 'INV-555',
    });
    const expectedAllFour = [
      'กรณีส่งซ่อม',
      '- แจ้งซ่อมด่วน',
      '- เบรกมีเสียงดัง',
      'หลังซ่อม/ผลการซ่อม',
      '- ทดสอบวิ่งแล้วปกติ',
      '- เปลี่ยนผ้าเบรกหน้า 1 ชุด',
    ].join('\n');
    expect(formatForm6Remarks(sendBoth, completeBoth)).toBe(expectedAllFour);
    const pairedEntries = buildForm6Entries([sendBoth, completeBoth]);
    expect(pairedEntries).toHaveLength(1);
    expect(pairedEntries[0].remarks).toBe(expectedAllFour);
    expect(pairedEntries[0].remarks).not.toContain('เลขที่');

    // 4. Paired send + complete partial (send details only + complete remarks only)
    const completePartial = makeMaintActivity({
      id: 'c2',
      activity_type: 'MAINTENANCE_COMPLETE',
      start_date: '2026-11-06',
      remarks: 'รับรถคืนเรียบร้อย',
      details: '',
    });
    const expectedPartial = [
      'กรณีส่งซ่อม',
      '- ตรวจเช็คระยะ 10,000 กม.',
      'หลังซ่อม/ผลการซ่อม',
      '- รับรถคืนเรียบร้อย',
    ].join('\n');
    expect(formatForm6Remarks(sendPartial, completePartial)).toBe(expectedPartial);
    expect(buildForm6Entries([sendPartial, completePartial])[0].remarks).toBe(expectedPartial);

    // 5. Neither filled (even with document_no) -> empty string, no '-', 'อยู่ระหว่างซ่อมบำรุง', or 'เลขที่'
    const sendEmpty = makeMaintActivity({
      id: 's3',
      activity_type: 'MAINTENANCE_SEND',
      start_date: '2026-11-08',
      remarks: null,
      details: '   ',
      document_no: 'REQ-999',
    });
    const completeEmpty = makeMaintActivity({
      id: 'c3',
      activity_type: 'MAINTENANCE_COMPLETE',
      start_date: '2026-11-09',
      remarks: '',
      details: null,
      document_no: 'INV-999',
    });
    expect(formatForm6Remarks(sendEmpty, null)).toBe('');
    expect(formatForm6Remarks(sendEmpty, completeEmpty)).toBe('');
    const unpairedEmptyEntry = buildForm6Entries([sendEmpty])[0];
    expect(unpairedEmptyEntry.remarks).toBe('');
    expect(unpairedEmptyEntry.remarks).not.toContain('-');
    expect(unpairedEmptyEntry.remarks).not.toContain('อยู่ระหว่างซ่อมบำรุง');
    expect(unpairedEmptyEntry.remarks).not.toContain('เลขที่');

    const pairedEmptyEntry = buildForm6Entries([sendEmpty, completeEmpty])[0];
    expect(pairedEmptyEntry.remarks).toBe('');
    expect(pairedEmptyEntry.remarks).not.toContain('-');
    expect(pairedEmptyEntry.remarks).not.toContain('อยู่ระหว่างซ่อมบำรุง');
    expect(pairedEmptyEntry.remarks).not.toContain('เลขที่');
  });

  it('SsoLoadingScreen renders Google Drive agency logo without =w400, with no-referrer and transparent wrapper', () => {
    const driveId = '1AbCdEfGhIjKlMnOpQrStUvWxYz';
    window.localStorage.setItem(
      'vehicleapp_portal_agency_logo_url',
      `https://drive.google.com/file/d/${driveId}/view?usp=sharing`
    );

    act(() => {
      root.render(React.createElement(SsoLoadingScreen));
    });

    const img = container.querySelector('img[alt="ตราสัญลักษณ์หน่วยงาน"]') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe(`https://lh3.googleusercontent.com/d/${driveId}`);
    expect(img!.getAttribute('src')).not.toContain('=w400');
    expect(img!.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img!.className).toContain('object-contain');
    expect(img!.className).toContain('bg-transparent');
    expect(img!.className).not.toContain('rounded-full');

    const wrapper = img!.parentElement as HTMLElement;
    expect(wrapper.className).toContain('bma-logo-spin-glow');
    expect(wrapper.className).toContain('bg-transparent');
    expect(wrapper.className).not.toContain('bg-white/95');
    expect(wrapper.className).not.toContain('border-2');
    expect(wrapper.className).not.toContain('p-2.5');
  });

  it('SsoLoadingScreen strips =w400 from cached lh3 URL and keeps circular glass badge only for fallback icon', () => {
    const driveId = '1ZyXwVuTsRqPoNmLkJiHgFeDcBa';
    window.localStorage.setItem(
      'vehicleapp_portal_agency_logo_url',
      `https://lh3.googleusercontent.com/d/${driveId}=w400`
    );

    act(() => {
      root.render(React.createElement(SsoLoadingScreen));
    });

    const img = container.querySelector('img[alt="ตราสัญลักษณ์หน่วยงาน"]') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe(`https://lh3.googleusercontent.com/d/${driveId}`);
    expect(img!.getAttribute('src')).not.toContain('=w400');

    // Empty cache -> fallback fa-building-shield inside circular glass badge
    act(() => {
      root.unmount();
    });
    window.localStorage.removeItem('vehicleapp_portal_agency_logo_url');
    root = createRoot(container);
    act(() => {
      root.render(React.createElement(SsoLoadingScreen));
    });

    expect(container.querySelector('img[alt="ตราสัญลักษณ์หน่วยงาน"]')).toBeNull();
    const fallbackIcon = container.querySelector('i.fa-building-shield') as HTMLElement | null;
    expect(fallbackIcon).not.toBeNull();
    const fallbackWrapper = fallbackIcon!.parentElement as HTMLElement;
    expect(fallbackWrapper.className).toContain('rounded-full');
    expect(fallbackWrapper.className).toContain('bg-white/95');
    expect(fallbackWrapper.className).toContain('border-2');
    expect(fallbackWrapper.className).toContain('p-2.5');
  });

  it('MaintenanceForm6Modal renders multi-line remarks with whitespace-pre-line and leaves empty remarks blank', () => {
    const activities: VehicleActivityRow[] = [
      makeMaintActivity({
        id: 'm-send-1',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-11-01',
        remarks: 'แจ้งซ่อมด่วน',
        details: 'เบรกมีเสียงดัง',
      }),
      makeMaintActivity({
        id: 'm-comp-1',
        activity_type: 'MAINTENANCE_COMPLETE',
        start_date: '2026-11-03',
        remarks: 'ทดสอบวิ่งปกติ',
        details: 'เปลี่ยนผ้าเบรก 1 ชุด',
      }),
      makeMaintActivity({
        id: 'm-send-2',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-11-10',
        remarks: null,
        details: '   ',
        document_no: 'DOC-999',
      }),
    ];

    act(() => {
      root.render(
        React.createElement(MaintenanceForm6Modal, {
          vehicle: MOCK_VEHICLE,
          activities,
          onClose: vi.fn(),
        })
      );
    });

    const tbodyRows = Array.from(document.querySelectorAll('tbody tr'));
    expect(tbodyRows).toHaveLength(2);

    const firstRemarksCell = tbodyRows[0].querySelector('td:last-child') as HTMLTableCellElement;
    expect(firstRemarksCell.className).toContain('whitespace-pre-line');
    expect(firstRemarksCell.className).toContain('break-words');
    expect(firstRemarksCell.textContent).toContain('กรณีส่งซ่อม');
    expect(firstRemarksCell.textContent).toContain('- แจ้งซ่อมด่วน');
    expect(firstRemarksCell.textContent).toContain('หลังซ่อม/ผลการซ่อม');
    expect(firstRemarksCell.textContent).toContain('- ทดสอบวิ่งปกติ');

    const secondRemarksCell = tbodyRows[1].querySelector('td:last-child') as HTMLTableCellElement;
    expect(secondRemarksCell.className).toContain('whitespace-pre-line');
    expect(secondRemarksCell.className).toContain('break-words');
    expect(secondRemarksCell.textContent).toBe('');
  });

  it('DashboardPage renders uniform table-fixed 5-column colgroup and wrap/align-top classes across urgent groups', async () => {
    const expiredVehicle = {
      ...MOCK_VEHICLE,
      id: 'veh-exp',
      vehicle_label: '1กข-1111 กรุงเทพมหานคร ทะเบียนยาวพิเศษมาก',
      computed_status_code: 'EXPIRED',
      status_code: 'EXPIRED',
      current_expiry_date: '2026-10-01',
    } as unknown as VehicleEnrichedRow;
    const warningVehicle = {
      ...MOCK_VEHICLE,
      id: 'veh-warn',
      vehicle_label: '2ขค-2222 กรุงเทพมหานคร',
      computed_status_code: 'WARNING',
      status_code: 'WARNING',
      current_expiry_date: '2026-12-20',
    } as unknown as VehicleEnrichedRow;

    vi.spyOn(vehicleService, 'listVehicles').mockResolvedValue([expiredVehicle, warningVehicle]);
    vi.spyOn(vehicleService, 'listRecentActivities').mockResolvedValue([]);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    act(() => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(DashboardPage)
          )
        )
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    const tables = Array.from(container.querySelectorAll('table'));
    expect(tables).toHaveLength(2);

    const expectedWidths = ['w-[24%]', 'w-[24%]', 'w-[21%]', 'w-[16%]', 'w-[15%]'];
    for (const table of tables) {
      expect(table.className).toContain('table-fixed');
      expect(table.className).toContain('w-full');
      expect(table.className).toContain('min-w-[760px]');

      const cols = Array.from(table.querySelectorAll('colgroup col'));
      expect(cols).toHaveLength(5);
      expect(cols.map((c) => c.className)).toEqual(expectedWidths);

      const cells = Array.from(table.querySelectorAll('tbody tr:first-child td'));
      expect(cells).toHaveLength(5);
      for (const cell of cells) {
        expect(cell.className).toContain('align-top');
      }
      expect(cells[0].className).toContain('break-words');
      expect(cells[1].className).toContain('break-words');
      expect(cells[2].className).toContain('break-words');
      const col1Btn = cells[0].querySelector('button');
      expect(col1Btn).not.toBeNull();
      expect(col1Btn!.className).toContain('max-w-full');
    }

    queryClient.clear();
  });

  it('DashboardPage renders 9 Portal-SSO-style .stat-card KPI buttons with distinct gradients, click navigation, and distinct pastel section headers across all 5 urgent groups', async () => {
    const urgentVehicles = [
      { ...MOCK_VEHICLE, id: 'veh-exp-kpi', computed_status_code: 'EXPIRED', status_code: 'EXPIRED', current_expiry_date: '2026-10-01' },
      { ...MOCK_VEHICLE, id: 'veh-mexp-kpi', computed_status_code: 'MAINTENANCE_EXPIRED', status_code: 'MAINTENANCE_EXPIRED', current_expiry_date: '2026-10-05' },
      { ...MOCK_VEHICLE, id: 'veh-warn-kpi', computed_status_code: 'WARNING', status_code: 'WARNING', current_expiry_date: '2026-12-20' },
      { ...MOCK_VEHICLE, id: 'veh-mwarn-kpi', computed_status_code: 'MAINTENANCE_WARNING', status_code: 'MAINTENANCE_WARNING', current_expiry_date: '2026-12-22' },
      { ...MOCK_VEHICLE, id: 'veh-maint-kpi', computed_status_code: 'MAINTENANCE', status_code: 'MAINTENANCE', current_expiry_date: '2027-05-01' },
    ] as unknown as VehicleEnrichedRow[];

    vi.spyOn(vehicleService, 'listVehicles').mockResolvedValue(urgentVehicles);
    vi.spyOn(vehicleService, 'listRecentActivities').mockResolvedValue(makeActivities(2));

    let currentLocation = '/';
    function LocationProbe() {
      const loc = useLocation();
      currentLocation = `${loc.pathname}${loc.search}`;
      return null;
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    let renderSeq = 0;
    const renderDashboard = () => {
      renderSeq += 1;
      act(() => {
        root.render(
          React.createElement(
            QueryClientProvider,
            { client: queryClient },
            React.createElement(
              MemoryRouter,
              { key: `dash-router-${renderSeq}`, initialEntries: ['/'] },
              React.createElement(LocationProbe),
              React.createElement(
                Routes,
                null,
                React.createElement(Route, { path: '/', element: React.createElement(DashboardPage) }),
                React.createElement(Route, { path: '/vehicles', element: React.createElement('div', null, 'VehiclesRoute') })
              )
            )
          )
        );
      });
    };

    renderDashboard();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    const statCards = Array.from(container.querySelectorAll('button.stat-card')) as HTMLButtonElement[];
    expect(statCards).toHaveLength(9);

    const expectedCards = [
      { label: 'ทั้งหมด', count: '5', route: '/vehicles' },
      { label: 'ปกติ', count: '0', route: '/vehicles?status=NORMAL' },
      { label: 'กำลังจะหมดอายุ', count: '1', route: '/vehicles?status=WARNING' },
      { label: 'ซ่อมฯ/กำลังหมดอายุ', count: '1', route: '/vehicles?status=MAINTENANCE_WARNING' },
      { label: 'สิ้นอายุแล้ว', count: '1', route: '/vehicles?status=EXPIRED' },
      { label: 'ซ่อมฯ/สิ้นอายุแล้ว', count: '1', route: '/vehicles?status=MAINTENANCE_EXPIRED' },
      { label: 'ซ่อมบำรุง', count: '1', route: '/vehicles?status=MAINTENANCE' },
      { label: 'ยุบสภาพรอจำหน่าย', count: '0', route: '/vehicles?status=DECOMMISSIONED' },
      { label: 'จำหน่าย', count: '0', route: '/vehicles?status=DISPOSED' },
    ];

    const gradientSet = new Set<string>();
    statCards.forEach((card, idx) => {
      const styleAttr = card.getAttribute('style') || '';
      expect(styleAttr).toContain('linear-gradient(');
      gradientSet.add(styleAttr);
      expect(card.getAttribute('title')).toBe(expectedCards[idx].label);
      expect(card.textContent).toContain(expectedCards[idx].label);
      expect(card.textContent).toContain(expectedCards[idx].count);
      expect(card.querySelector('.deco-1')).not.toBeNull();
      expect(card.querySelector('.deco-2')).not.toBeNull();
      expect(card.querySelector('.stat-content')).not.toBeNull();
      expect(card.querySelector('.stat-icon-box')).not.toBeNull();
    });
    expect(gradientSet.size).toBe(9);

    // Distinct semantic pastel headers for "รายการที่ต้องติดตามเร่งด่วน" (warm rose/orange/amber)
    // vs "กิจกรรมล่าสุด" (cool sky/cyan/indigo)
    const headings = Array.from(container.querySelectorAll('h2'));
    const urgentHeading = headings.find((h) => h.textContent?.includes('รายการที่ต้องติดตามเร่งด่วน'));
    const recentHeading = headings.find((h) => h.textContent?.includes('กิจกรรมล่าสุด'));
    expect(urgentHeading).toBeTruthy();
    expect(recentHeading).toBeTruthy();

    const urgentHeader = urgentHeading!.closest('div.bg-gradient-to-r') as HTMLElement | null;
    const recentHeader = recentHeading!.closest('div.bg-gradient-to-r') as HTMLElement | null;
    expect(urgentHeader).not.toBeNull();
    expect(recentHeader).not.toBeNull();

    expect(urgentHeader!.className).toContain('from-rose-50');
    expect(urgentHeader!.className).toContain('via-orange-50/90');
    expect(urgentHeader!.className).toContain('to-amber-50/80');
    expect(urgentHeader!.className).toContain('dark:from-rose-950/60');

    expect(recentHeader!.className).toContain('from-sky-50');
    expect(recentHeader!.className).toContain('via-cyan-50/90');
    expect(recentHeader!.className).toContain('to-indigo-50/80');
    expect(recentHeader!.className).toContain('dark:from-sky-950/60');
    expect(urgentHeader!.className).not.toBe(recentHeader!.className);

    // "กิจกรรมล่าสุด" must remain a <div>-based feed (zero <table> inside its section) with sky-700 link
    const recentSection = recentHeading!.closest('section') as HTMLElement;
    expect(recentSection.querySelectorAll('table')).toHaveLength(0);
    const recentViewAllBtn = Array.from(recentSection.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ดูทั้งหมด')
    );
    expect(recentViewAllBtn).toBeTruthy();
    expect(recentViewAllBtn!.className).toContain('text-sky-700');
    expect(recentViewAllBtn!.className).toContain('dark:text-sky-300');

    // All 5 status-matched pastel sub-group bars, links, and thead tints
    const expectedUrgentThemes = [
      { bar: 'bg-rose-50/90', link: 'text-rose-700', thead: 'bg-rose-50/45' },
      { bar: 'bg-pink-50/90', link: 'text-pink-700', thead: 'bg-pink-50/45' },
      { bar: 'bg-amber-50/90', link: 'text-amber-800', thead: 'bg-amber-50/45' },
      { bar: 'bg-orange-50/90', link: 'text-orange-800', thead: 'bg-orange-50/45' },
      { bar: 'bg-sky-50/90', link: 'text-sky-700', thead: 'bg-sky-50/45' },
    ];
    const theads = Array.from(container.querySelectorAll('table thead'));
    expect(theads).toHaveLength(5);
    const groupLinks = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('ดูทั้งหมดในกลุ่มนี้')
    );
    expect(groupLinks).toHaveLength(5);
    expectedUrgentThemes.forEach((t, idx) => {
      expect(theads[idx].className).toContain(t.thead);
      expect(groupLinks[idx].className).toContain(t.link);
      expect(groupLinks[idx].parentElement!.className).toContain(t.bar);
    });

    // Verify KPI click navigation (TOTAL -> /vehicles, WARNING -> /vehicles?status=WARNING)
    act(() => {
      statCards[2].click();
    });
    expect(currentLocation).toBe('/vehicles?status=WARNING');

    renderDashboard();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const totalCard = container.querySelector('button.stat-card') as HTMLButtonElement;
    act(() => {
      totalCard.click();
    });
    expect(currentLocation).toBe('/vehicles');

    queryClient.clear();
  });
});
