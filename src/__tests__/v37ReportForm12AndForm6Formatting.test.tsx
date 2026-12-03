/**
 * @vitest-environment jsdom
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildForm12RowData,
  formatForm12CarName,
  formatForm12Org,
  formatForm12Plate,
  formatForm12PriceText,
  formatForm12Spec,
  renderForm12Pages,
} from '@/features/vehicle-print/form12CanvasRenderer';
import {
  buildForm6Entries,
  formatForm6RepairLocation,
  renderForm6Pages,
} from '@/features/vehicle-print/form6CanvasRenderer';
import { VehicleShell } from '@/components/layout/VehicleShell';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { MaintenanceForm6Modal } from '@/components/reports/MaintenanceForm6Modal';
import { ReportForm12Page } from '@/pages/ReportForm12Page';
import { vehicleService } from '@/services/vehicleService';
import { portalDirectoryService } from '@/services/portalDirectoryService';
import type { VehicleActivityRow, VehicleEnrichedRow } from '@/types/vehicle.types';

function makeVehicle(overrides: Partial<VehicleEnrichedRow> = {}): VehicleEnrichedRow {
  return {
    id: 'veh-1',
    vehicle_code: 'VH0001',
    vehicle_type_id: 'vt-1',
    vehicle_type_code: 'CAR',
    vehicle_type_name: 'รถยนต์ตรวจการณ์',
    vehicle_type_sort_order: 1,
    is_vessel: false,
    asset_category: 'CAR',
    vehicle_type_icon: 'fa-car',
    vehicle_usage_type: 'POSITION',
    license_plate: '1กข 8888',
    province: 'กรุงเทพมหานคร',
    vessel_name: null,
    vessel_license_no: null,
    asset_name: null,
    license_no: null,
    vehicle_label: '1กข 8888 กรุงเทพมหานคร',
    brand: 'Toyota',
    model: 'Hilux Revo',
    model_year: 2023,
    engine_cc: 2400,
    price: 890000,
    acquisition_date: '2023-05-15',
    disposal_date: null,
    current_expiry_date: '2027-05-15',
    days_until_expiry: 120,
    office_id: 'off-1',
    office_name: 'สำนักเทศกิจ',
    department_id: 'dept-1',
    department_name: 'ส่วนตรวจและบังคับการ 1',
    division_id: 'div-1',
    division_name: 'กลุ่มงานกิจการพิเศษ',
    caretaker_personnel_id: null,
    caretaker_name: null,
    caretaker_position_display: null,
    caretaker_position: null,
    caretaker_level: null,
    status_code: 'NORMAL',
    computed_status_code: 'NORMAL',
    is_under_maintenance: false,
    attachment_folder_id: null,
    latest_file_url: null,
    remarks: 'ใช้งานประจำ',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeMaintActivity(overrides: Partial<VehicleActivityRow> = {}): VehicleActivityRow {
  return {
    id: 'act-1',
    activity_code: 'ACT-0001',
    vehicle_id: 'veh-1',
    activity_type: 'MAINTENANCE_SEND',
    activity_label_th: 'ส่งซ่อมบำรุง',
    document_no: 'DOC-001',
    start_date: '2026-11-01',
    expiry_date: null,
    location: 'กองโรงงานช่างกล สำนักการคลัง',
    details: 'เปลี่ยนถ่ายน้ำมันเครื่อง',
    file_url: null,
    file_name: null,
    odometer_km: 45000,
    repair_items: [{ description: 'เปลี่ยนน้ำมันเครื่อง', amount: 1850.5 }],
    repair_cost: 1850.5,
    remarks: null,
    previous_status: 'NORMAL',
    new_status: 'MAINTENANCE',
    recorded_by_user_id: 'u-1',
    recorded_by_name: 'ผู้บันทึก',
    updated_by_user_id: null,
    updated_by_name: null,
    recorded_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
    ...overrides,
  };
}

describe('Vehicle App v3.7 — Form 1 , 2 Shared Formatters', () => {
  it('formatForm12CarName combines vehicle_type_name + brand, or falls back cleanly', () => {
    expect(
      formatForm12CarName({
        vehicle_type_name: 'รถยนต์ตรวจการณ์',
        brand: 'Toyota',
        vehicle_label: 'fallback',
      })
    ).toBe('รถยนต์ตรวจการณ์ Toyota');

    expect(
      formatForm12CarName({
        vehicle_type_name: '  รถจักรยานยนต์  ',
        brand: null,
        vehicle_label: 'fallback',
      })
    ).toBe('รถจักรยานยนต์');

    expect(
      formatForm12CarName({
        vehicle_type_name: '',
        brand: 'Honda',
        vehicle_label: 'fallback',
      })
    ).toBe('Honda');

    expect(
      formatForm12CarName({
        vehicle_type_name: '   ',
        brand: '',
        vehicle_label: 'รถตรวจการณ์ 01',
      })
    ).toBe('รถตรวจการณ์ 01');

    expect(
      formatForm12CarName({
        vehicle_type_name: '',
        brand: null,
        vehicle_label: '',
      })
    ).toBe('-');
  });

  it('formatForm12Spec formats full, partial, empty, string numbers, and AD→BE conversion', () => {
    // Full with AD year
    expect(
      formatForm12Spec({
        model: 'Hilux Revo',
        model_year: 2023,
        engine_cc: 2400,
      })
    ).toBe('- รุ่น/แบบ Hilux Revo\n- ปีที่จดทะเบียน 2566\n- ความจุกระบอกสูบ 2,400 cc');

    // BE year already >= 2400
    expect(
      formatForm12Spec({
        model: 'Camry',
        model_year: 2567,
        engine_cc: 2500,
      })
    ).toBe('- รุ่น/แบบ Camry\n- ปีที่จดทะเบียน 2567\n- ความจุกระบอกสูบ 2,500 cc');

    // Runtime string numbers (e.g. from Supabase/JSON)
    expect(
      formatForm12Spec({
        model: 'D-Max',
        model_year: '2022' as unknown as number,
        engine_cc: '1900' as unknown as number,
      })
    ).toBe('- รุ่น/แบบ D-Max\n- ปีที่จดทะเบียน 2565\n- ความจุกระบอกสูบ 1,900 cc');

    // Partial: zero / null / blank fields omitted
    expect(
      formatForm12Spec({
        model: '  ',
        model_year: 0,
        engine_cc: 1500,
      })
    ).toBe('- ความจุกระบอกสูบ 1,500 cc');

    expect(
      formatForm12Spec({
        model: 'Civic',
        model_year: null,
        engine_cc: 0,
      })
    ).toBe('- รุ่น/แบบ Civic');

    // Empty returns '-'
    expect(
      formatForm12Spec({
        model: null,
        model_year: null,
        engine_cc: null,
      })
    ).toBe('-');

    expect(
      formatForm12Spec({
        model: '   ',
        model_year: '' as unknown as number,
        engine_cc: '   ' as unknown as number,
      })
    ).toBe('-');
  });

  it('buildForm12RowData converts digits to Thai numerals while preserving cc unit', () => {
    const rowThai = buildForm12RowData(makeVehicle(), 1, true);
    expect(rowThai.seq).toBe('๑');
    expect(rowThai.specText).toBe(
      '- รุ่น/แบบ Hilux Revo\n- ปีที่จดทะเบียน ๒๕๖๖\n- ความจุกระบอกสูบ ๒,๔๐๐ cc'
    );
    expect(rowThai.plateText).toBe('๑กข ๘๘๘๘\nกรุงเทพมหานคร');
    expect(rowThai.orgText).toBe('ส่วนตรวจและบังคับการ ๑\nกลุ่มงานกิจการพิเศษ');

    const rowArabic = buildForm12RowData(makeVehicle(), 1, false);
    expect(rowArabic.seq).toBe('1');
    expect(rowArabic.specText).toBe(
      '- รุ่น/แบบ Hilux Revo\n- ปีที่จดทะเบียน 2566\n- ความจุกระบอกสูบ 2,400 cc'
    );
  });

  it('formatForm12Plate handles car plate+province, plate-only, vessel/other fallbacks', () => {
    expect(
      formatForm12Plate({
        license_plate: '1กข 8888',
        province: 'กรุงเทพมหานคร',
      })
    ).toBe('1กข 8888\nกรุงเทพมหานคร');

    expect(
      formatForm12Plate({
        license_plate: '1กข 8888',
        province: null,
      })
    ).toBe('1กข 8888');

    expect(
      formatForm12Plate({
        license_plate: null,
        province: null,
        vessel_license_no: '640012345',
        license_no: 'LIC-999',
        vehicle_label: 'เรือตรวจการณ์ 1',
      })
    ).toBe('640012345');

    expect(
      formatForm12Plate({
        license_plate: '',
        province: '',
        vessel_license_no: '',
        license_no: 'LIC-999',
        vehicle_label: 'เสาผูกเรือ 1',
      })
    ).toBe('LIC-999');

    expect(
      formatForm12Plate({
        license_plate: null,
        province: null,
        vessel_license_no: null,
        license_no: null,
        vehicle_label: 'เสาผูกเรือ 1',
      })
    ).toBe('เสาผูกเรือ 1');

    expect(formatForm12Plate({})).toBe('-');
  });

  it('formatForm12Org formats Lv3 only, Lv3+Lv4, Lv2 fallback, and deduplicates identical names', () => {
    // Lv3 only
    expect(
      formatForm12Org({
        office_name: 'สำนักเทศกิจ',
        department_name: 'ส่วนตรวจและบังคับการ 1',
        division_name: null,
      })
    ).toBe('ส่วนตรวจและบังคับการ 1');

    // Lv3 + Lv4
    expect(
      formatForm12Org({
        office_name: 'สำนักเทศกิจ',
        department_name: 'ส่วนตรวจและบังคับการ 1',
        division_name: 'กลุ่มงานกิจการพิเศษ',
      })
    ).toBe('ส่วนตรวจและบังคับการ 1\nกลุ่มงานกิจการพิเศษ');

    // Lv2 fallback when Lv3 is empty
    expect(
      formatForm12Org({
        office_name: 'สำนักเทศกิจ',
        department_name: '',
        division_name: null,
      })
    ).toBe('สำนักเทศกิจ');

    // Deduplicate identical Lv3 & Lv4
    expect(
      formatForm12Org({
        office_name: 'สำนักเทศกิจ',
        department_name: 'ฝ่ายบริหารงานทั่วไป',
        division_name: 'ฝ่ายบริหารงานทั่วไป',
      })
    ).toBe('ฝ่ายบริหารงานทั่วไป');

    // Empty returns '-'
    expect(
      formatForm12Org({
        office_name: null,
        department_name: null,
        division_name: null,
      })
    ).toBe('-');
  });
});

describe('Vehicle App v3.7 — Form 6 Repair Location Formatter & Entries', () => {
  it('formatForm6RepairLocation splits government/agency units and keeps trailing numbers attached', () => {
    expect(formatForm6RepairLocation('กองโรงงานช่างกล สำนักการคลัง')).toBe(
      'กองโรงงานช่างกล\nสำนักการคลัง'
    );
    expect(formatForm6RepairLocation('กองโรงงานช่างกล เขต 1')).toBe('กองโรงงานช่างกล\nเขต 1');
    expect(formatForm6RepairLocation('กองโรงงานช่างกล เขต ๑')).toBe('กองโรงงานช่างกล\nเขต ๑');
    expect(formatForm6RepairLocation('สำนักการคลัง   กรุงเทพมหานคร')).toBe(
      'สำนักการคลัง\nกรุงเทพมหานคร'
    );
  });

  it('formatForm6RepairLocation keeps commercial/company/shop names intact on a single line', () => {
    expect(formatForm6RepairLocation('บริษัท เอ บี ซี จำกัด')).toBe('บริษัท เอ บี ซี จำกัด');
    expect(formatForm6RepairLocation('ห้างหุ้นส่วน เอ บี ซี จำกัด')).toBe(
      'ห้างหุ้นส่วน เอ บี ซี จำกัด'
    );
    expect(formatForm6RepairLocation('ร้าน เอ บี ซี เซอวิส')).toBe('ร้าน เอ บี ซี เซอวิส');
    expect(formatForm6RepairLocation('หจก. เอ บี ซี')).toBe('หจก. เอ บี ซี');
    expect(formatForm6RepairLocation('บจก. เอ บี ซี')).toBe('บจก. เอ บี ซี');
    expect(formatForm6RepairLocation('บ. เอ บี ซี')).toBe('บ. เอ บี ซี');
    expect(formatForm6RepairLocation('อู่ ช่างสมชาย การช่าง')).toBe('อู่ ช่างสมชาย การช่าง');
    expect(formatForm6RepairLocation('ศูนย์บริการ โตโยต้า บางนา')).toBe(
      'ศูนย์บริการ โตโยต้า บางนา'
    );
    expect(formatForm6RepairLocation('ศูนย์โตโยต้า พระราม 2')).toBe('ศูนย์โตโยต้า พระราม 2');
    expect(formatForm6RepairLocation('เอ บี ซี เซอวิส')).toBe('เอ บี ซี เซอวิส');
  });

  it('formatForm6RepairLocation preserves explicit line breaks and handles empty values', () => {
    expect(formatForm6RepairLocation('กองโรงงานช่างกล\n  สำนัก   การคลัง')).toBe(
      'กองโรงงานช่างกล\nสำนัก การคลัง'
    );
    expect(formatForm6RepairLocation('')).toBe('-');
    expect(formatForm6RepairLocation('   ')).toBe('-');
    expect(formatForm6RepairLocation(null)).toBe('-');
    expect(formatForm6RepairLocation(undefined)).toBe('-');
  });

  it('buildForm6Entries applies formatForm6RepairLocation across all 3 branches', () => {
    const activities: VehicleActivityRow[] = [
      // Branch 1: pending send superseded by another send
      makeMaintActivity({
        id: 'm1',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-10-01',
        location: 'กองโรงงานช่างกล สำนักการคลัง',
      }),
      // Branch 2: paired send + complete
      makeMaintActivity({
        id: 'm2',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-10-10',
        location: 'กองโรงงานช่างกล เขต 1',
      }),
      makeMaintActivity({
        id: 'm3',
        activity_type: 'MAINTENANCE_COMPLETE',
        start_date: '2026-10-12',
        location: 'บริษัท เอ บี ซี จำกัด',
      }),
      // Branch 3: trailing unpaired send
      makeMaintActivity({
        id: 'm4',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-10-20',
        location: 'กองโรงงานช่างกล เขต 2',
      }),
    ];

    const entries = buildForm6Entries(activities);
    expect(entries).toHaveLength(3);
    expect(entries[0].location).toBe('กองโรงงานช่างกล\nสำนักการคลัง');
    expect(entries[1].location).toBe('บริษัท เอ บี ซี จำกัด');
    expect(entries[2].location).toBe('กองโรงงานช่างกล\nเขต 2');
  });
});

describe('Vehicle App v3.7 — DOM Verification for Form 6 Modal & ReportForm12Page', () => {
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

  it('MaintenanceForm6Modal renders whitespace-pre-line break-words on สถานที่ซ่อม cell', () => {
    const activities: VehicleActivityRow[] = [
      makeMaintActivity({
        id: 'm-send-1',
        activity_type: 'MAINTENANCE_SEND',
        start_date: '2026-11-01',
        location: 'กองโรงงานช่างกล สำนักการคลัง',
      }),
    ];

    act(() => {
      root.render(
        React.createElement(MaintenanceForm6Modal, {
          vehicle: makeVehicle(),
          activities,
          onClose: vi.fn(),
        })
      );
    });

    const tbodyRow = document.querySelector('tbody tr');
    expect(tbodyRow).not.toBeNull();
    const cells = Array.from(tbodyRow!.querySelectorAll('td'));
    // Columns: [0]=seq, [1]=odo, [2]=item, [3]=baht, [4]=satang, [5]=location, [6]=date, [7]=remarks
    const locationCell = cells[5] as HTMLTableCellElement;
    expect(locationCell.className).toContain('whitespace-pre-line');
    expect(locationCell.className).toContain('break-words');
    expect(locationCell.textContent).toBe('กองโรงงานช่างกล\nสำนักการคลัง');
  });

  it('ReportForm12Page renders "แบบ 1 , 2", "สังกัดหน่วยงาน", align-top, and whitespace-pre-line', async () => {
    vi.spyOn(vehicleService, 'listVehicles').mockResolvedValue([makeVehicle()]);
    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue([]);
    vi.spyOn(portalDirectoryService, 'listOrgUnits').mockResolvedValue([]);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(ReportForm12Page)
        )
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    // Heading contains "แบบ 1 , 2"
    const heading = container.querySelector('h2');
    expect(heading?.textContent).toContain('รายงานทะเบียนรถราชการ (แบบ 1 , 2)');

    // Header column renamed to "สังกัดหน่วยงาน" (not "สังกัดหน่วยงานใด")
    const ths = Array.from(container.querySelectorAll('thead th'));
    const orgTh = ths[4];
    expect(orgTh?.textContent?.trim()).toBe('สังกัดหน่วยงาน');

    // Body row cells: all 9 have align-top; spec(2), plate(3), org(4), remarks(8) have whitespace-pre-line
    const bodyRow = container.querySelector('tbody tr');
    expect(bodyRow).not.toBeNull();
    const tds = Array.from(bodyRow!.querySelectorAll('td'));
    expect(tds).toHaveLength(9);

    for (const td of tds) {
      expect(td.className).toContain('align-top');
    }

    expect(tds[2].className).toContain('whitespace-pre-line');
    expect(tds[3].className).toContain('whitespace-pre-line');
    expect(tds[4].className).toContain('whitespace-pre-line');
    expect(tds[8].className).toContain('whitespace-pre-line');

    expect(tds[2].textContent).toContain('- รุ่น/แบบ Hilux Revo');
    expect(tds[2].textContent).toContain('- ปีที่จดทะเบียน ๒๕๖๖');
    expect(tds[2].textContent).toContain('- ความจุกระบอกสูบ ๒,๔๐๐ cc');
    expect(tds[3].textContent).toBe('๑กข ๘๘๘๘\nกรุงเทพมหานคร');
    expect(tds[4].textContent).toBe('ส่วนตรวจและบังคับการ ๑\nกลุ่มงานกิจการพิเศษ');
  });

  it('VehicleShell renders "แบบ 1 , 2" in sidebar and header metadata for /reports/form-1-2 and /reports', async () => {
    vi.spyOn(vehicleService, 'listSettings').mockResolvedValue([]);
    vi.spyOn(vehicleService, 'listVehicles').mockResolvedValue([]);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    await act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/reports/form-1-2'] },
              React.createElement(
                Routes,
                null,
                React.createElement(
                  Route,
                  { path: '/*', element: React.createElement(VehicleShell) },
                  React.createElement(Route, {
                    path: 'reports/form-1-2',
                    element: React.createElement('div', null, 'child'),
                  })
                )
              )
            )
          )
        )
      );
    });

    const headerTitle = container.querySelector('header h1');
    expect(headerTitle?.textContent?.trim()).toBe('รายงานแบบ 1 , 2');
    expect(container.textContent).toContain('แบบ 1 , 2');
    expect(container.textContent).not.toContain('แบบ 1 และ 2');

    // Also verify /reports fallback subtitle
    await act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(
              MemoryRouter,
              { key: 'reports-route', initialEntries: ['/reports'] },
              React.createElement(
                Routes,
                null,
                React.createElement(
                  Route,
                  { path: '/*', element: React.createElement(VehicleShell) },
                  React.createElement(Route, {
                    path: 'reports',
                    element: React.createElement('div', null, 'reports-index'),
                  })
                )
              )
            )
          )
        )
      );
    });

    expect(container.textContent).toContain(
      'แบบฟอร์มรายงานทะเบียนรถราชการ (แบบ 1 , 2) และประวัติการซ่อมบำรุง (แบบ 6)'
    );
  });
});

describe('Vehicle App v3.7 — Edge Cases & Canvas Draw-Call Verification', () => {
  it('formatForm12PriceText handles numbers, numeric strings, empty/invalid values, and Thai numerals', () => {
    expect(formatForm12PriceText(890000, false)).toBe('890,000.00');
    expect(formatForm12PriceText(890000.5, true)).toBe('๘๙๐,๐๐๐.๕๐');
    expect(formatForm12PriceText('890000', false)).toBe('890,000.00');
    expect(formatForm12PriceText(' 12500.75 ', true)).toBe('๑๒,๕๐๐.๗๕');
    expect(formatForm12PriceText('', false)).toBe('-');
    expect(formatForm12PriceText('   ', false)).toBe('-');
    expect(formatForm12PriceText(null, false)).toBe('-');
    expect(formatForm12PriceText(undefined, false)).toBe('-');
    expect(formatForm12PriceText(Number.NaN, false)).toBe('-');
    expect(formatForm12PriceText('abc', false)).toBe('-');
  });

  it('formatForm12Spec omits negative, non-numeric garbage, and non-finite inputs', () => {
    expect(
      formatForm12Spec({
        model: 'Ranger',
        model_year: -2020,
        engine_cc: 'abc' as unknown as number,
      })
    ).toBe('- รุ่น/แบบ Ranger');

    expect(
      formatForm12Spec({
        model: null,
        model_year: Number.POSITIVE_INFINITY,
        engine_cc: -1500,
      })
    ).toBe('-');
  });

  it('formatForm6RepairLocation handles gov-prefix precedence, English commercial suffixes, CRLF, and leading digits', () => {
    // Government prefix overrides commercial suffix keyword
    expect(formatForm6RepairLocation('กองช่าง ออโต้')).toBe('กองช่าง\nออโต้');
    // English commercial suffixes stay single-line
    expect(formatForm6RepairLocation('ABC Motors Co., Ltd.')).toBe('ABC Motors Co., Ltd.');
    expect(formatForm6RepairLocation('Siam Auto Garage')).toBe('Siam Auto Garage');
    // CRLF explicit line breaks and blank lines normalized cleanly
    expect(formatForm6RepairLocation('กองโรงงานช่างกล\r\n\r\n  สำนัก   การคลัง')).toBe(
      'กองโรงงานช่างกล\nสำนัก การคลัง'
    );
    // Leading numeric token does not crash when lines is empty
    expect(formatForm6RepairLocation('1 กองช่าง')).toBe('1\nกองช่าง');
  });

  it('renderForm12Pages & renderForm6Pages draw updated headers and multi-line cells onto Canvas 2D', async () => {
    const drawnTexts: string[] = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
      fillText: vi.fn((text: string) => {
        drawnTexts.push(text);
      }),
    } as unknown as CanvasRenderingContext2D;

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(mockCtx);
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,stub');

    try {
      const form12Urls = await renderForm12Pages({
        usageType: 'POSITION',
        vehicles: [makeVehicle()],
        headerOrgText: 'สำนักเทศกิจ',
        useThaiNumerals: true,
      });
      expect(form12Urls).toHaveLength(1);
      expect(drawnTexts).toContain('สังกัดหน่วยงาน');
      expect(drawnTexts).not.toContain('สังกัดหน่วยงานใด');
      expect(drawnTexts).toContain('- รุ่น/แบบ Hilux Revo');
      expect(drawnTexts).toContain('- ปีที่จดทะเบียน ๒๕๖๖');
      expect(drawnTexts).toContain('- ความจุกระบอกสูบ ๒,๔๐๐ cc');
      expect(drawnTexts).toContain('๑กข ๘๘๘๘');
      expect(drawnTexts).toContain('กรุงเทพมหานคร');
      expect(drawnTexts).toContain('ส่วนตรวจและบังคับการ ๑');
      expect(drawnTexts).toContain('กลุ่มงานกิจการพิเศษ');

      drawnTexts.length = 0;

      const form6Urls = await renderForm6Pages({
        vehicle: makeVehicle(),
        activities: [
          makeMaintActivity({
            id: 'c1',
            activity_type: 'MAINTENANCE_SEND',
            start_date: '2026-10-01',
            location: 'กองโรงงานช่างกล สำนักการคลัง',
          }),
          makeMaintActivity({
            id: 'c2',
            activity_type: 'MAINTENANCE_SEND',
            start_date: '2026-10-10',
            location: 'บริษัท เอ บี ซี จำกัด',
          }),
        ],
        useThaiNumerals: false,
      });
      expect(form6Urls).toHaveLength(1);
      expect(drawnTexts).toContain('กองโรงงานช่างกล');
      expect(drawnTexts).toContain('สำนักการคลัง');
      expect(drawnTexts).toContain('บริษัท เอ บี ซี จำกัด');
    } finally {
      getContextSpy.mockRestore();
      toDataUrlSpy.mockRestore();
    }
  });
});
