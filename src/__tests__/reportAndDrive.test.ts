import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeNineStatusSummary,
  filterReportVehicles,
  groupCarsForReport,
  groupVesselsForReport,
} from '@/lib/reportUtils';
import {
  buildVehicleSubFolderPath,
  clampMaxFileMb,
  driveBridgeService,
  extractGoogleDriveId,
  formatBangkokRecordDateFolder,
  formatDriveBridgeFetchError,
  MAX_DRIVE_BRIDGE_FILE_MB,
  sanitizeDriveFolderSegment,
  validateAttachmentFile,
} from '@/services/driveBridgeService';
import type { VehicleEnrichedRow } from '@/types/vehicle.types';

function makeRow(partial: Partial<VehicleEnrichedRow>): VehicleEnrichedRow {
  return {
    id: partial.id ?? 'id-1',
    vehicle_code: partial.vehicle_code ?? 'VH0001',
    vehicle_type_id: 'vt-1',
    vehicle_type_code: partial.vehicle_type_code ?? 'CAR',
    vehicle_type_name: partial.vehicle_type_name ?? 'รถยนต์',
    is_vessel: partial.is_vessel ?? false,
    vehicle_type_icon: 'fa-car-side',
    license_plate: partial.license_plate ?? 'กท 1001',
    province: 'กรุงเทพมหานคร',
    vessel_name: partial.vessel_name ?? null,
    vessel_license_no: partial.vessel_license_no ?? null,
    vehicle_label: partial.vehicle_label ?? 'กท 1001 กรุงเทพมหานคร',
    brand: null,
    model: null,
    model_year: null,
    engine_cc: null,
    price: null,
    acquisition_date: null,
    disposal_date: null,
    current_expiry_date: partial.current_expiry_date ?? '2026-12-31',
    days_until_expiry: 10,
    office_id: 'off-1',
    office_name: 'สำนักงานตรวจและบังคับการ',
    department_id: 'dept-1',
    department_name: partial.department_name ?? 'ฝ่ายบริหารงานทั่วไป',
    division_id: null,
    division_name: null,
    caretaker_personnel_id: null,
    caretaker_name: null,
    caretaker_position_display: null,
    caretaker_position: null,
    caretaker_level: null,
    status_code: partial.status_code ?? 'NORMAL',
    computed_status_code: partial.computed_status_code ?? partial.status_code ?? 'NORMAL',
    is_under_maintenance: false,
    attachment_folder_id: null,
    latest_file_url: null,
    remarks: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

describe('Phase 3: Report grouping & 9-status summary', () => {
  const sample: VehicleEnrichedRow[] = [
    makeRow({ id: 'c1', vehicle_type_name: 'รถยนต์', department_name: 'ฝ่าย ก', status_code: 'EXPIRED' }),
    makeRow({ id: 'c2', vehicle_type_name: 'รถจักรยานยนต์', department_name: 'ฝ่าย ก', status_code: 'NORMAL' }),
    makeRow({ id: 'c3', vehicle_type_name: 'รถยนต์', department_name: 'ฝ่าย ข', status_code: 'MAINTENANCE_WARNING' }),
    makeRow({ id: 'v1', is_vessel: true, vehicle_type_code: 'VESSEL', vehicle_type_name: 'เรือ', vessel_name: 'เรือ 1', department_name: 'ฝ่าย ข', status_code: 'WARNING' }),
    makeRow({ id: 'v2', is_vessel: true, vehicle_type_code: 'VESSEL', vehicle_type_name: 'เรือ', vessel_name: 'เรือ 2', department_name: 'ฝ่าย ข', status_code: 'DISPOSED' }),
  ];

  it('computes all 9 summary counters accurately', () => {
    const summary = computeNineStatusSummary(sample);
    expect(summary).toEqual({
      total: 5,
      normal: 1,
      warning: 1,
      expired: 1,
      maintenance: 0,
      maintenance_warning: 1,
      maintenance_expired: 0,
      decommissioned: 0,
      disposed: 1,
    });
  });

  it('filters by category, status, and department and groups cars/vessels strictly', () => {
    const { cars, vessels } = filterReportVehicles(sample, {
      category: 'all',
      status: 'all',
      department: 'all',
    });
    expect(cars).toHaveLength(3);
    expect(vessels).toHaveLength(2);

    const carGroups = groupCarsForReport(cars);
    expect(carGroups.map((g) => g.department)).toEqual(['ฝ่าย ก', 'ฝ่าย ข']);
    expect(carGroups[0].types.map((t) => t.vehicleTypeName)).toHaveLength(2);

    const vesselGroups = groupVesselsForReport(vessels);
    expect(vesselGroups).toHaveLength(1);
    expect(vesselGroups[0].department).toBe('ฝ่าย ข');
    // WARNING priority (3) precedes DISPOSED priority (8)
    expect(vesselGroups[0].statuses.map((s) => s.statusCode)).toEqual(['WARNING', 'DISPOSED']);

    const onlyVessels = filterReportVehicles(sample, {
      category: 'vessel',
      status: 'WARNING',
      department: 'ฝ่าย ข',
    });
    expect(onlyVessels.cars).toHaveLength(0);
    expect(onlyVessels.vessels.map((v) => v.id)).toEqual(['v1']);
  });
});

describe('Phase 3: Google Drive Bridge helpers', () => {
  it('extracts Google Drive folder/file IDs from URLs and raw IDs', () => {
    expect(extractGoogleDriveId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz')).toBe(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz'
    );
    expect(extractGoogleDriveId('https://drive.google.com/file/d/1XyZ9876543210AbCdEf/view?usp=sharing')).toBe(
      '1XyZ9876543210AbCdEf'
    );
    expect(extractGoogleDriveId('https://drive.google.com/open?id=1PqRsTuVwXyZ123456')).toBe(
      '1PqRsTuVwXyZ123456'
    );
    expect(extractGoogleDriveId('1RawFolderId_12345')).toBe('1RawFolderId_12345');
    expect(extractGoogleDriveId('bad')).toBe('');
  });

  it('validates allowed MIME types and file size limits (capped at GAS Drive Bridge 15 MB ceiling)', () => {
    expect(MAX_DRIVE_BRIDGE_FILE_MB).toBe(15);
    expect(validateAttachmentFile({ name: 'doc.pdf', type: 'application/pdf', size: 1024 }, 10).valid).toBe(true);
    expect(validateAttachmentFile({ name: 'img.png', type: 'image/png', size: 5 * 1024 * 1024 }, 10).valid).toBe(true);
    expect(validateAttachmentFile({ name: 'bad.svg', type: 'image/svg+xml', size: 500 }, 10).valid).toBe(false);
    expect(validateAttachmentFile({ name: 'huge.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }, 10).valid).toBe(false);
    // Exact 15 MB ceiling passes; anything above 15 MB is rejected even if caller passes 20 MB
    expect(validateAttachmentFile({ name: 'max.pdf', type: 'application/pdf', size: 15 * 1024 * 1024 }, 15).valid).toBe(true);
    const overCeiling = validateAttachmentFile({ name: 'over.pdf', type: 'application/pdf', size: 16 * 1024 * 1024 }, 20);
    expect(overCeiling.valid).toBe(false);
    expect(overCeiling.error).toContain('15 MB');

    // NaN / non-finite / empty values must NEVER bypass size validation
    expect(clampMaxFileMb(Number.NaN)).toBe(10);
    expect(clampMaxFileMb(Number.POSITIVE_INFINITY)).toBe(10);
    expect(clampMaxFileMb('')).toBe(10);
    expect(clampMaxFileMb('25')).toBe(15);
    expect(clampMaxFileMb('-5')).toBe(1);
    const nanLimitCheck = validateAttachmentFile(
      { name: 'huge100.pdf', type: 'application/pdf', size: 100 * 1024 * 1024 },
      Number.NaN
    );
    expect(nanLimitCheck.valid).toBe(false);
    expect(nanLimitCheck.error).toContain('10 MB');
  });
});

describe('v2.1 Google Drive Bridge: 2-Level Subfolders, Dual-Protocol & CORS Diagnostics', () => {
  const VALID_GAS_URL = 'https://script.google.com/macros/s/AKfycbxTestValidBridge1234567890/exec';
  const VALID_FOLDER_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz12345';

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sanitizes Level-1 folder segments and formats Level-2 Bangkok recording date as DD-MM-BBBB', () => {
    expect(sanitizeDriveFolderSegment('กท.1234/2569')).toBe('กท.1234-2569');
    expect(sanitizeDriveFolderSegment('  เรือตรวจการณ์:*?"<>|\\ 01  ')).toBe('เรือตรวจการณ์ 01');
    expect(sanitizeDriveFolderSegment('   ')).toBe('');
    expect(sanitizeDriveFolderSegment('A'.repeat(130))).toHaveLength(100);

    // 2026-11-30 10:00 UTC = 2026-11-30 17:00 Asia/Bangkok -> 30-11-2569
    expect(formatBangkokRecordDateFolder(new Date('2026-11-30T10:00:00Z'))).toBe('30-11-2569');
    // 2026-11-30 18:30 UTC = 2026-12-01 01:30 Asia/Bangkok -> 01-12-2569
    expect(formatBangkokRecordDateFolder(new Date('2026-11-30T18:30:00Z'))).toBe('01-12-2569');
    // ISO date string -> DD-MM-BBBB
    expect(formatBangkokRecordDateFolder('2026-11-30')).toBe('30-11-2569');

    expect(
      buildVehicleSubFolderPath({
        level1: 'กท.1234/2569',
        recordDate: new Date('2026-11-30T10:00:00Z'),
      })
    ).toEqual(['กท.1234-2569', '30-11-2569']);

    expect(
      buildVehicleSubFolderPath({
        level1: '   ',
        recordDate: '2026-11-30',
      })
    ).toEqual(['ไม่ระบุทะเบียน', '30-11-2569']);
  });

  it('formats Failed to fetch / CORS errors into actionable 4-point Thai diagnostics', () => {
    const msg = formatDriveBridgeFetchError(new TypeError('Failed to fetch'));
    expect(msg).toContain('Who has access');
    expect(msg).toContain('Anyone');
    expect(msg).toContain('doGet');
    expect(msg).toContain('Authorize');

    expect(formatDriveBridgeFetchError(new Error('Drive quota exceeded'))).toBe('Drive quota exceeded');
  });

  it('verifyBridgePing supports GET verify&mode=ping, v2.5 fallback, POST fallback on Failed to fetch, and Thai CORS diagnostics', async () => {
    // 1. Direct GET ?action=verify&mode=ping succeeds
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, version: '2.1.0', service: 'VehicleApp-DriveBridge' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const res1 = await driveBridgeService.verifyBridgePing(VALID_GAS_URL);
    expect(res1.ok).toBe(true);
    expect(res1.message).toContain('2.1.0');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Legacy Portal SSO v2.5 responds with JSON mentioning missing folderId -> treated as reachable
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, version: '2.5.0', message: 'ไม่พบพารามิเตอร์ folderId' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const res2 = await driveBridgeService.verifyBridgePing(VALID_GAS_URL);
    expect(res2.ok).toBe(true);
    expect(res2.message).toContain('v2.5+');

    // 3. GET throws Failed to fetch (v1.0 script without doGet) -> falls back to POST { action: 'ping' }
    fetchMock.mockReset();
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, version: '1.0.0', message: 'pong' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    const res3 = await driveBridgeService.verifyBridgePing(VALID_GAS_URL);
    expect(res3.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1]?.method).toBe('POST');

    // 4. Both GET & POST fail with Failed to fetch -> clear Thai CORS diagnostic
    fetchMock.mockReset();
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const res4 = await driveBridgeService.verifyBridgePing(VALID_GAS_URL);
    expect(res4.ok).toBe(false);
    expect(res4.message).toContain('Who has access');
  });

  it('testFolderLink preserves valid GET JSON errors without masking via POST and falls back to POST only on transport failure', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // 1. Valid JSON error from GET must NOT trigger POST fallback
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, version: '2.8.0', message: 'ไม่สามารถเข้าถึงโฟลเดอร์ได้: Access denied' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const errRes = await driveBridgeService.testFolderLink({
      bridgeUrl: VALID_GAS_URL,
      folderIdOrUrl: VALID_FOLDER_ID,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.message).toContain('ไม่สามารถเข้าถึงโฟลเดอร์ได้');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Transport failure (Failed to fetch) on GET falls back to POST testFolder
    fetchMock.mockReset();
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, folderId: VALID_FOLDER_ID, folderName: 'โฟลเดอร์ภาษีรถ' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
    const okRes = await driveBridgeService.testFolderLink({
      bridgeUrl: VALID_GAS_URL,
      folderIdOrUrl: VALID_FOLDER_ID,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.folderName).toBe('โฟลเดอร์ภาษีรถ');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uploadFile sends dual-protocol payload with 2-level subFolderPath, retries legacy uploadFile action, and never poisons folderId with root', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    class MockFileReader {
      result: string | ArrayBuffer | null = 'data:application/pdf;base64,JVBERi0xLjQK';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const sampleFile = new File(['%PDF-1.4'], 'receipt.pdf', { type: 'application/pdf' });

    // 1. First call gets Unsupported action: upload -> retries with action: 'uploadFile'
    //    Response intentionally omits folderId to verify we never fall back to root folderId
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: 'Unsupported action: upload' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            url: 'https://drive.google.com/file/d/file-abc-123/view',
            fileName: 'receipt.pdf',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );

    const result = await driveBridgeService.uploadFile({
      bridgeUrl: VALID_GAS_URL,
      folderIdOrUrl: VALID_FOLDER_ID,
      vehicleCode: 'VH0001',
      vehicleLabel: 'กท.1234/2569',
      level1FolderLabel: 'กท.1234/2569',
      recordDate: new Date('2026-11-30T10:00:00Z'),
      targetType: 'activity',
      file: sampleFile,
      maxFileMb: 10,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));

    expect(firstBody.action).toBe('upload');
    expect(secondBody.action).toBe('uploadFile');
    // Dual-protocol keys present
    expect(firstBody.base64).toBe('JVBERi0xLjQK');
    expect(firstBody.base64Data).toBe('JVBERi0xLjQK');
    expect(firstBody.filename).toBe('receipt.pdf');
    expect(firstBody.fileName).toBe('receipt.pdf');
    // 2-level folder path [Layer 1, DD-MM-BBBB]
    expect(firstBody.subFolderPath).toEqual(['กท.1234-2569', '30-11-2569']);
    expect(firstBody.existingFolderId).toBe('');
    // Never falls back to rootFolderId!
    expect(result.folderId).toBe('');
    expect(result.url).toBe('https://drive.google.com/file/d/file-abc-123/view');
    expect(result.fileName).toBe('receipt.pdf');
  });
});
