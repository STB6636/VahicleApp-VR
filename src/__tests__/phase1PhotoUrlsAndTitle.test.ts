import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatVehicleEditModalTitle,
  resolveVehiclePhotoUrls,
} from '@/lib/vehicleFormUtils';
import type { VehicleUpsertInput } from '@/types/vehicle.types';

const { mockInsert, mockUpdate, mockFrom } = vi.hoisted(() => {
  const mockSingle = vi.fn().mockResolvedValue({
    data: { id: 'veh-1', vehicle_code: 'VH-001' },
    error: null,
  });
  const mockSelect = vi.fn(() => ({ single: mockSingle }));
  const mockEq = vi.fn(() => ({ select: mockSelect, error: null }));
  const mockInsert = vi.fn((_payload: Record<string, unknown>) => ({ select: mockSelect }));
  const mockUpdate = vi.fn((_payload: Record<string, unknown>) => ({ eq: mockEq }));
  const mockFrom = vi.fn((table: string) => {
    if (table === 'audit_logs') {
      return { insert: vi.fn().mockResolvedValue({ error: null }) };
    }
    return { insert: mockInsert, update: mockUpdate };
  });
  return { mockInsert, mockUpdate, mockFrom };
});

vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: mockFrom,
  },
}));

vi.mock('@/stores/useAuthStore', () => ({
  useAuthStore: {
    getState: () => ({
      user: { id: 'user-1', username: 'admin' },
      personnel: { full_name: 'ผู้ดูแลระบบ' },
    }),
  },
}));

import { vehicleService } from '@/services/vehicleService';

const baseVehicleInput: VehicleUpsertInput = {
  vehicle_type_id: 'vt-1',
  license_plate: '1กก-8888',
  province: 'สงขลา',
  vessel_name: null,
  vessel_license_no: null,
  brand: 'TOYOTA',
  model: 'HILUX',
  model_year: 2024,
  engine_cc: 2400,
  price: 900000,
  acquisition_date: '2024-01-01',
  disposal_date: null,
  current_expiry_date: '2026-12-31',
  office_id: null,
  department_id: null,
  division_id: null,
  caretaker_personnel_id: null,
  status_code: 'NORMAL',
  is_under_maintenance: false,
  remarks: null,
};

describe('Phase 1: resolveVehiclePhotoUrls', () => {
  it('returns trimmed, deduplicated photo_urls preserving order', () => {
    expect(
      resolveVehiclePhotoUrls({
        photo_urls: [' https://a.com/1.jpg ', '', '   ', 'https://a.com/2.jpg', 'https://a.com/1.jpg'],
        photo_url: 'https://old.com/deleted.jpg',
      })
    ).toEqual(['https://a.com/1.jpg', 'https://a.com/2.jpg']);
  });

  it('does NOT re-inject photo_url when photo_urls is non-empty', () => {
    expect(
      resolveVehiclePhotoUrls({
        photo_urls: ['https://a.com/2.jpg'],
        photo_url: 'https://a.com/1.jpg',
      })
    ).toEqual(['https://a.com/2.jpg']);
  });

  it('falls back to photo_url when photo_urls is empty, null, or undefined', () => {
    expect(resolveVehiclePhotoUrls({ photo_urls: [], photo_url: ' https://legacy.com/a.jpg ' })).toEqual([
      'https://legacy.com/a.jpg',
    ]);
    expect(resolveVehiclePhotoUrls({ photo_urls: null, photo_url: 'https://legacy.com/a.jpg' })).toEqual([
      'https://legacy.com/a.jpg',
    ]);
    expect(resolveVehiclePhotoUrls({ photo_url: 'https://legacy.com/a.jpg' })).toEqual([
      'https://legacy.com/a.jpg',
    ]);
  });

  it('returns empty array for null/undefined vehicle or empty values', () => {
    expect(resolveVehiclePhotoUrls(null)).toEqual([]);
    expect(resolveVehiclePhotoUrls(undefined)).toEqual([]);
    expect(resolveVehiclePhotoUrls({ photo_urls: ['  ', ''], photo_url: '   ' })).toEqual([]);
  });
});

describe('Phase 1: formatVehicleEditModalTitle', () => {
  it('formats VESSEL using vessel_name or vehicle_code fallback', () => {
    expect(
      formatVehicleEditModalTitle({
        asset_group: 'VESSEL',
        vessel_name: ' เรือตรวจการณ์ 1 ',
        vehicle_code: 'VH-001',
      })
    ).toBe('แก้ไขยานพาหนะ (เรือตรวจการณ์ 1)');

    expect(
      formatVehicleEditModalTitle({
        asset_category: 'VESSEL',
        vessel_name: '   ',
        vehicle_code: 'VH-002',
      })
    ).toBe('แก้ไขยานพาหนะ (VH-002)');
  });

  it('formats OTHER using asset_name or vehicle_code fallback', () => {
    expect(
      formatVehicleEditModalTitle({
        asset_group: 'OTHER',
        asset_name: 'หลักผูกเรือ A',
        vehicle_code: 'VH-003',
      })
    ).toBe('แก้ไขยานพาหนะ (หลักผูกเรือ A)');

    expect(
      formatVehicleEditModalTitle({
        asset_group: 'OTHER',
        asset_name: null,
        vehicle_code: 'VH-004',
      })
    ).toBe('แก้ไขยานพาหนะ (VH-004)');
  });

  it('formats VEHICLE/CAR using license_plate + province or vehicle_code fallback', () => {
    expect(
      formatVehicleEditModalTitle({
        asset_group: 'VEHICLE',
        license_plate: '1กก-8888',
        province: 'สงขลา',
        vehicle_code: 'VH-005',
      })
    ).toBe('แก้ไขยานพาหนะ (1กก-8888 สงขลา)');

    expect(
      formatVehicleEditModalTitle({
        license_plate: '1กก-8888',
        province: null,
      })
    ).toBe('แก้ไขยานพาหนะ (1กก-8888)');

    expect(
      formatVehicleEditModalTitle({
        license_plate: '',
        province: '',
        vehicle_code: 'VH-006',
      })
    ).toBe('แก้ไขยานพาหนะ (VH-006)');

    expect(formatVehicleEditModalTitle({})).toBe('แก้ไขยานพาหนะ ()');
  });

  it('falls through empty asset_group to asset_category and normalizes case/whitespace', () => {
    expect(
      formatVehicleEditModalTitle({
        asset_group: '   ',
        asset_category: 'VESSEL',
        vessel_name: 'เรือตรวจการณ์ 9',
      })
    ).toBe('แก้ไขยานพาหนะ (เรือตรวจการณ์ 9)');

    expect(
      formatVehicleEditModalTitle({
        asset_group: '  other ',
        asset_name: 'หลักผูกเรือ B',
      })
    ).toBe('แก้ไขยานพาหนะ (หลักผูกเรือ B)');
  });
});

describe('Phase 1: vehicleService photo_urls normalization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('createVehicle normalizes photo_urls and syncs photo_url to first item', async () => {
    await vehicleService.createVehicle({
      ...baseVehicleInput,
      photo_urls: [' https://img/1.jpg ', 'https://img/2.jpg', 'https://img/1.jpg', ''],
      photo_url: 'https://stale/0.jpg',
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: ['https://img/1.jpg', 'https://img/2.jpg'],
        photo_url: 'https://img/1.jpg',
      })
    );
  });

  it('createVehicle clears photo_url when photo_urls is explicitly empty array', async () => {
    await vehicleService.createVehicle({
      ...baseVehicleInput,
      photo_urls: [],
      photo_url: 'https://stale/0.jpg',
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: [],
        photo_url: null,
      })
    );
  });

  it('createVehicle syncs photo_urls from legacy photo_url when photo_urls is omitted', async () => {
    await vehicleService.createVehicle({
      ...baseVehicleInput,
      photo_url: ' https://legacy/only.jpg ',
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: ['https://legacy/only.jpg'],
        photo_url: 'https://legacy/only.jpg',
      })
    );
  });

  it('updateVehicle normalizes photo_urls and syncs photo_url', async () => {
    await vehicleService.updateVehicle('veh-1', {
      ...baseVehicleInput,
      photo_urls: ['https://img/a.jpg', 'https://img/b.jpg'],
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: ['https://img/a.jpg', 'https://img/b.jpg'],
        photo_url: 'https://img/a.jpg',
      })
    );
  });

  it('updateVehicle syncs photo_urls from legacy photo_url when only photo_url is passed', async () => {
    await vehicleService.updateVehicle('veh-1', {
      ...baseVehicleInput,
      photo_url: 'https://legacy/u.jpg',
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: ['https://legacy/u.jpg'],
        photo_url: 'https://legacy/u.jpg',
      })
    );
  });

  it('updateVehicle does not overwrite photo fields when both are omitted', async () => {
    await vehicleService.updateVehicle('veh-1', { ...baseVehicleInput });
    const payload = mockUpdate.mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    expect('photo_urls' in (payload ?? {})).toBe(false);
    expect('photo_url' in (payload ?? {})).toBe(false);
  });

  it('createVehicle preserves legacy photo_url when photo_urls is null', async () => {
    await vehicleService.createVehicle({
      ...baseVehicleInput,
      photo_urls: null,
      photo_url: ' https://legacy/from-null.jpg ',
    });

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        photo_urls: ['https://legacy/from-null.jpg'],
        photo_url: 'https://legacy/from-null.jpg',
      })
    );
  });

  it('updateVehicle preserves legacy photo_url when photo_urls is null, and coerces solo null to []', async () => {
    await vehicleService.updateVehicle('veh-1', {
      ...baseVehicleInput,
      photo_urls: null,
      photo_url: 'https://legacy/keep.jpg',
    });
    expect(mockUpdate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        photo_urls: ['https://legacy/keep.jpg'],
        photo_url: 'https://legacy/keep.jpg',
      })
    );

    await vehicleService.updateVehicle('veh-1', {
      ...baseVehicleInput,
      photo_urls: null,
    });
    expect(mockUpdate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        photo_urls: [],
        photo_url: null,
      })
    );
  });

  it('updateVehicleAttachment normalizes photo_urls, legacy photo_url, and leaves photos untouched when omitted', async () => {
    await vehicleService.updateVehicleAttachment('veh-1', {
      photo_urls: [' https://att/1.jpg ', 'https://att/2.jpg', 'https://att/1.jpg'],
      photo_url: 'https://att/stale.jpg',
    });
    expect(mockUpdate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        photo_urls: ['https://att/1.jpg', 'https://att/2.jpg'],
        photo_url: 'https://att/1.jpg',
      })
    );

    await vehicleService.updateVehicleAttachment('veh-1', {
      photo_urls: null,
      photo_url: ' https://att/legacy.jpg ',
    });
    expect(mockUpdate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        photo_urls: ['https://att/legacy.jpg'],
        photo_url: 'https://att/legacy.jpg',
      })
    );

    await vehicleService.updateVehicleAttachment('veh-1', {
      latest_file_url: 'https://drive/doc.pdf',
    });
    const thirdPayload = mockUpdate.mock.calls[2]?.[0];
    expect(thirdPayload).toBeDefined();
    expect(thirdPayload?.latest_file_url).toBe('https://drive/doc.pdf');
    expect('photo_urls' in (thirdPayload ?? {})).toBe(false);
    expect('photo_url' in (thirdPayload ?? {})).toBe(false);
  });
});
