/**
 * @vitest-environment jsdom
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildModelsByBrand,
  dedupeSuggestions,
  findNearDuplicate,
  normalizeSuggestionText,
} from '@/lib/suggestionUtils';
import { SuggestionCombobox } from '@/components/common/SuggestionCombobox';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import {
  filterCaretakerCandidates,
  SmartCaretakerCombobox,
} from '@/components/common/SmartCaretakerCombobox';
import { vehicleService } from '@/services/vehicleService';
import { supabase } from '@/lib/supabaseClient';
import type { PortalPersonnelDirectoryRow, VehicleUpsertInput } from '@/types/vehicle.types';

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Vehicle App v3.9 — suggestionUtils (normalize, dedupe, buildModelsByBrand, findNearDuplicate)', () => {
  it('normalizeSuggestionText applies Thai NFC normalization, trims & collapses whitespace, and uppercases in english-upper mode', () => {
    // Canonical Thai combining-mark reordering under NFC: tone mark (U+0E48) + below-vowel (U+0E38) -> U+0E38 + U+0E48
    const nonCanonicalThai = 'ก\u0E48\u0E38ง   มหานคร';
    const canonicalThai = 'ก\u0E38\u0E48ง มหานคร';
    expect(normalizeSuggestionText(nonCanonicalThai, 'thai')).toBe(canonicalThai);
    expect(normalizeSuggestionText('  กรุงเทพ   มหานคร  ', 'thai')).toBe('กรุงเทพ มหานคร');
    expect(normalizeSuggestionText('  hilux   revo  ', 'english-upper')).toBe('HILUX REVO');
    expect(normalizeSuggestionText('Cafe\u0301', 'thai')).toBe('Café');
    expect(normalizeSuggestionText(null, 'thai')).toBe('');
    expect(normalizeSuggestionText(undefined, 'english-upper')).toBe('');
  });

  it('dedupeSuggestions deduplicates case/whitespace/NFC variants, preserves priorityItems order, and sorts remaining by locale', () => {
    // Non-canonical Thai combining-mark order (tone U+0E48 before below-vowel U+0E38) vs canonical NFC
    const nonCanonicalThungSong = 'ท\u0E48\u0E38งสง';
    const canonicalThungSong = 'ท\u0E38\u0E48งสง';
    expect(nonCanonicalThungSong).not.toBe(canonicalThungSong);
    expect(nonCanonicalThungSong.normalize('NFC')).toBe(canonicalThungSong);

    const resultThai = dedupeSuggestions(
      ['เชียงใหม่', '  ขอนแก่น  ', nonCanonicalThungSong, canonicalThungSong, 'กรุงเทพมหานคร', '', null, undefined, 'ชลบุรี'],
      {
        mode: 'thai',
        priorityItems: ['กรุงเทพมหานคร', 'นนทบุรี'],
      }
    );

    // Priority items stay at the top in exact order; NFC & exact duplicates are removed; remaining sorted in Thai locale
    expect(resultThai.slice(0, 2)).toEqual(['กรุงเทพมหานคร', 'นนทบุรี']);
    expect(resultThai).toHaveLength(6);
    expect(resultThai.slice(2)).toEqual(
      ['ขอนแก่น', 'ชลบุรี', canonicalThungSong, 'เชียงใหม่'].sort((a, b) => a.localeCompare(b, 'th'))
    );

    const resultEn = dedupeSuggestions(
      ['toyota', '  TOYOTA  ', 'Honda', 'isuzu', 'honda  ', 'FORD'],
      {
        mode: 'english-upper',
        priorityItems: ['toyota'],
      }
    );
    expect(resultEn).toEqual(['TOYOTA', 'FORD', 'HONDA', 'ISUZU']);
  });

  it('buildModelsByBrand groups normalized models per brand and produces deduplicated sorted allModels', () => {
    const { modelsByBrand, allModels } = buildModelsByBrand([
      { brand: 'toyota', model: 'hilux  revo' },
      { brand: '  TOYOTA ', model: 'HILUX REVO' },
      { brand: 'Toyota', model: 'fortuner' },
      { brand: 'isuzu', model: 'd-max' },
      { brand: null, model: 'orphan  model' },
      { brand: 'HONDA', model: '   ' },
    ]);

    expect(modelsByBrand).toEqual({
      TOYOTA: ['FORTUNER', 'HILUX REVO'],
      ISUZU: ['D-MAX'],
    });
    expect(allModels).toEqual(['D-MAX', 'FORTUNER', 'HILUX REVO', 'ORPHAN MODEL']);
  });

  it('findNearDuplicate detects typos (TOYOYA -> TOYOTA, FORTUNEER -> FORTUNER) and returns null for exact matches or short (< 4) inputs', () => {
    const brands = ['TOYOTA', 'ISUZU', 'HONDA', 'MITSUBISHI'];
    const models = ['FORTUNER', 'HILUX REVO', 'D-MAX', 'CAMRY'];

    expect(findNearDuplicate('TOYOYA', brands, 'english-upper')).toBe('TOYOTA');
    expect(findNearDuplicate('toyoya', brands, 'english-upper')).toBe('TOYOTA');
    expect(findNearDuplicate('FORTUNEER', models, 'english-upper')).toBe('FORTUNER');

    // Exact match (regardless of case/spaces) returns null
    expect(findNearDuplicate('TOYOTA', brands, 'english-upper')).toBeNull();
    expect(findNearDuplicate('  toyota ', brands, 'english-upper')).toBeNull();
    expect(findNearDuplicate('fortuner', models, 'english-upper')).toBeNull();

    // Short (< 4 chars) returns null
    expect(findNearDuplicate('TOY', brands, 'english-upper')).toBeNull();
    expect(findNearDuplicate('AB', ['ABC', 'ABD'], 'english-upper')).toBeNull();
    expect(findNearDuplicate('', brands, 'english-upper')).toBeNull();
  });
});

describe('Vehicle App v3.9 — SuggestionCombobox + ResponsiveModal Portal, Focus, Filtering, Blur/Tab, Escape & Typo Guard', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    document.body.classList.remove('bma-modal-open');
    vi.restoreAllMocks();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    document.body.classList.remove('bma-modal-open');
    vi.restoreAllMocks();
  });

  it('renders autoComplete="off", opens portal listbox at zIndex 10050 showing all on focus, filters live, and closes on blur/Tab', () => {
    const onBlur = vi.fn();

    function Harness() {
      const [val, setVal] = useState('TOYOTA');
      return (
        <div>
          <SuggestionCombobox
            id="brand-combo"
            ariaLabel="ยี่ห้อรถ"
            value={val}
            onChange={setVal}
            onBlur={onBlur}
            suggestions={['TOYOTA', 'HONDA', 'ISUZU', 'HILUX REVO']}
            uppercase
            normalizeMode="english-upper"
          />
          <button type="button" id="next-focusable">
            ถัดไป
          </button>
        </div>
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const input = container.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input).not.toBeNull();
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(document.body.querySelector('ul[role="listbox"]')).toBeNull();

    // Focus -> shows ALL suggestions even though input already has 'TOYOTA'
    act(() => {
      input.focus();
    });

    const listbox = document.body.querySelector<HTMLUListElement>('ul[role="listbox"]')!;
    expect(listbox).not.toBeNull();
    expect(listbox.parentElement).toBe(document.body);
    expect(listbox.style.zIndex).toBe('10050');

    const allOptions = Array.from(listbox.querySelectorAll('li[role="option"]')).map((li) =>
      li.textContent?.trim()
    );
    expect(allOptions).toEqual(['TOYOTA', 'HONDA', 'ISUZU', 'HILUX REVO']);

    // Live normalized filtering (lowercase + extra spaces)
    act(() => {
      setNativeInputValue(input, '  hilux   revo ');
    });
    const filteredOptions = Array.from(
      document.body.querySelectorAll('ul[role="listbox"] li[role="option"]')
    ).map((li) => li.textContent?.trim());
    expect(filteredOptions).toEqual(['HILUX REVO']);

    // Blur (e.g., Tab to next focusable element outside wrapper/portal) closes dropdown
    const nextBtn = container.querySelector<HTMLButtonElement>('#next-focusable')!;
    act(() => {
      input.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, relatedTarget: nextBtn })
      );
    });
    expect(document.body.querySelector('ul[role="listbox"]')).toBeNull();
    expect(onBlur).toHaveBeenCalledTimes(1);
  });

  it('Escape closes ONLY the open SuggestionCombobox dropdown and does NOT close parent ResponsiveModal', () => {
    const onModalClose = vi.fn();

    function ModalHarness() {
      const [val, setVal] = useState('');
      return (
        <ResponsiveModal open onClose={onModalClose} title="ทดสอบฟอร์ม">
          <SuggestionCombobox
            id="modal-brand-combo"
            ariaLabel="ยี่ห้อรถ"
            value={val}
            onChange={setVal}
            suggestions={['TOYOTA', 'HONDA']}
            uppercase
          />
        </ResponsiveModal>
      );
    }

    act(() => {
      root.render(<ModalHarness />);
    });

    const input = document.body.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input).not.toBeNull();

    act(() => {
      input.focus();
    });
    expect(document.body.querySelector('ul[role="listbox"]')).not.toBeNull();

    // First Escape closes ONLY the dropdown
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });

    expect(document.body.querySelector('ul[role="listbox"]')).toBeNull();
    expect(onModalClose).not.toHaveBeenCalled();

    // Second Escape (now dropdown is closed) closes the parent ResponsiveModal
    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(onModalClose).toHaveBeenCalledTimes(1);
  });

  it('Escape on SuggestionCombobox with empty suggestions (no visible dropdown) DOES close parent ResponsiveModal immediately', () => {
    const onModalClose = vi.fn();

    function EmptySuggestionsModalHarness() {
      const [val, setVal] = useState('');
      return (
        <ResponsiveModal open onClose={onModalClose} title="ทดสอบฟอร์มไม่มีรายการ">
          <SuggestionCombobox
            id="empty-combo"
            ariaLabel="ยี่ห้อรถ"
            value={val}
            onChange={setVal}
            suggestions={[]}
          />
        </ResponsiveModal>
      );
    }

    act(() => {
      root.render(<EmptySuggestionsModalHarness />);
    });

    const input = document.body.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    act(() => {
      input.focus();
    });
    expect(document.body.querySelector('ul[role="listbox"]')).toBeNull();

    act(() => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(onModalClose).toHaveBeenCalledTimes(1);
  });

  it('Typo Guard displays near-duplicate chip for TOYOYA and one-click chip applies TOYOTA', () => {
    const onChangeSpy = vi.fn();

    function TypoGuardHarness() {
      const [val, setVal] = useState('TOYOYA');
      return (
        <SuggestionCombobox
          id="typo-combo"
          ariaLabel="ยี่ห้อรถ"
          value={val}
          onChange={(next) => {
            onChangeSpy(next);
            setVal(next);
          }}
          suggestions={['TOYOTA', 'HONDA', 'ISUZU']}
          uppercase
          normalizeMode="english-upper"
          enableTypoGuard
        />
      );
    }

    act(() => {
      root.render(<TypoGuardHarness />);
    });

    const statusBanner = container.querySelector('[role="status"]');
    expect(statusBanner).not.toBeNull();
    expect(statusBanner!.textContent).toContain('TOYOTA');

    const applyBtn = Array.from(statusBanner!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ใช้ค่านี้')
    ) as HTMLButtonElement;
    expect(applyBtn).toBeTruthy();

    act(() => {
      applyBtn.click();
    });

    const input = container.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(onChangeSpy).toHaveBeenCalledWith('TOYOTA');
    expect(input.value).toBe('TOYOTA');
    // Typo guard disappears once exact match is applied
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

describe('Vehicle App v3.9 — SmartCaretakerCombobox autoComplete="off" & Deduplication by p.id', () => {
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

  it('renders autoComplete="off" and deduplicates personnel with identical p.id in both pure filter and rendered listbox', () => {
    const duplicatePersonnel: PortalPersonnelDirectoryRow[] = [
      {
        id: 'p-1',
        full_name: 'นายสมชาย ขับดี',
        position_name: 'พนักงานขับรถยนต์',
        office_id: 'off-1',
        department_id: 'dept-1',
      },
      {
        id: 'p-1',
        full_name: 'นายสมชาย ขับดี (ซ้ำ)',
        position_name: 'พนักงานขับรถยนต์',
        office_id: 'off-1',
        department_id: 'dept-1',
      },
      {
        id: 'p-2',
        full_name: 'นายวิชัย ขับเก่ง',
        position_name: 'พนักงานขับรถยนต์',
        office_id: 'off-1',
        department_id: 'dept-1',
      },
    ];

    const filtered = filterCaretakerCandidates({
      personnel: duplicatePersonnel,
      officeId: 'off-1',
      departmentId: 'dept-1',
      defaultPosition: 'พนักงานขับรถยนต์',
      showAllInOrg: false,
    });
    expect(filtered.map((p) => p.id)).toEqual(['p-1', 'p-2']);

    act(() => {
      root.render(
        <SmartCaretakerCombobox
          personnel={duplicatePersonnel}
          value={null}
          onChange={vi.fn()}
          officeId="off-1"
          departmentId="dept-1"
          defaultPosition="พนักงานขับรถยนต์"
          showAllInOrg={false}
          onToggleShowAll={vi.fn()}
        />
      );
    });

    const input = container.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    expect(input).not.toBeNull();
    expect(input.getAttribute('autocomplete')).toBe('off');

    act(() => {
      input.focus();
    });

    const options = Array.from(container.querySelectorAll('ul[role="listbox"] li[role="option"]'));
    expect(options).toHaveLength(2);
    expect(options[0].textContent).toContain('นายสมชาย ขับดี');
    expect(options[0].textContent).not.toContain('(ซ้ำ)');
    expect(options[1].textContent).toContain('นายวิชัย ขับเก่ง');
    // Counter also reflects deduplicated count (2 / 2 คน, not 2 / 3 คน)
    expect(container.textContent).toContain('(2 / 2 คน)');
  });
});

describe('Vehicle App v3.9 — vehicleService.createVehicle & updateVehicle Strip division_id', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('createVehicle strips division_id from DB insert payload even if passed', async () => {
    let insertedVehiclePayload: Record<string, unknown> | null = null;

    vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'vehicles') {
        return {
          insert: vi.fn((payload: Record<string, unknown>) => {
            insertedVehiclePayload = payload;
            return {
              select: vi.fn(() => ({
                single: vi.fn().mockResolvedValue({
                  data: { id: 'veh-new-1', vehicle_code: 'VH0100' },
                  error: null,
                }),
              })),
            };
          }),
        } as never;
      }
      // audit_logs
      return {
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      } as never;
    });

    const payloadWithLegacyDivision: VehicleUpsertInput = {
      vehicle_type_id: 'vt-car',
      vehicle_usage_type: 'CENTRAL',
      license_plate: '1กข 9999',
      province: 'กรุงเทพมหานคร',
      vessel_name: null,
      vessel_license_no: null,
      brand: 'TOYOTA',
      model: 'HILUX REVO',
      model_year: 2568,
      engine_cc: 2400,
      price: 900000,
      acquisition_date: '2025-01-01',
      disposal_date: null,
      current_expiry_date: '2027-01-01',
      office_id: 'off-1',
      department_id: 'dept-1',
      division_id: 'legacy-div-1',
      caretaker_personnel_id: null,
      status_code: 'NORMAL',
      is_under_maintenance: false,
      remarks: null,
    };

    const created = await vehicleService.createVehicle(payloadWithLegacyDivision);
    expect(created).toEqual({ id: 'veh-new-1', vehicle_code: 'VH0100' });
    expect(insertedVehiclePayload).not.toBeNull();
    expect('division_id' in insertedVehiclePayload!).toBe(false);
    expect(insertedVehiclePayload!.office_id).toBe('off-1');
    expect(insertedVehiclePayload!.department_id).toBe('dept-1');
  });

  it('updateVehicle strips division_id from DB update payload even if passed', async () => {
    let updatedVehiclePayload: Record<string, unknown> | null = null;

    vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'vehicles') {
        return {
          update: vi.fn((payload: Record<string, unknown>) => {
            updatedVehiclePayload = payload;
            return {
              eq: vi.fn(() => ({
                select: vi.fn(() => ({
                  single: vi.fn().mockResolvedValue({
                    data: { id: 'veh-1', vehicle_code: 'VH0001' },
                    error: null,
                  }),
                })),
              })),
            };
          }),
        } as never;
      }
      // audit_logs
      return {
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      } as never;
    });

    const payloadWithLegacyDivision: VehicleUpsertInput = {
      vehicle_type_id: 'vt-car',
      vehicle_usage_type: 'POSITION',
      license_plate: '1กข 8888',
      province: 'กรุงเทพมหานคร',
      vessel_name: null,
      vessel_license_no: null,
      brand: 'TOYOTA',
      model: 'FORTUNER',
      model_year: 2568,
      engine_cc: 2800,
      price: 1500000,
      acquisition_date: '2025-02-01',
      disposal_date: null,
      current_expiry_date: '2027-02-01',
      office_id: 'off-1',
      department_id: 'dept-1',
      division_id: 'legacy-div-99',
      caretaker_personnel_id: null,
      status_code: 'NORMAL',
      is_under_maintenance: false,
      remarks: null,
    };

    const updated = await vehicleService.updateVehicle('veh-1', payloadWithLegacyDivision);
    expect(updated).toEqual({ id: 'veh-1', vehicle_code: 'VH0001' });
    expect(updatedVehiclePayload).not.toBeNull();
    expect('division_id' in updatedVehiclePayload!).toBe(false);
    expect(updatedVehiclePayload!.office_id).toBe('off-1');
    expect(updatedVehiclePayload!.department_id).toBe('dept-1');
  });
});
