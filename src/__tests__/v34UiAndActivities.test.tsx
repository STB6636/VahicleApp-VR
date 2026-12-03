/**
 * @vitest-environment jsdom
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatConsolidatedOrg } from '@/lib/vehicleFormUtils';
import { SsoLoadingScreen } from '@/components/common/SsoLoadingScreen';
import { VehiclePhotoLightbox } from '@/components/vehicles/VehiclePhotoLightbox';
import { VehicleActivitiesAllModal } from '@/components/vehicles/VehicleActivitiesAllModal';
import { buildVehicleActivitiesReportHtml } from '@/lib/printVehicleActivities';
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
