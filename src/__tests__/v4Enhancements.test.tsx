/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  containsThaiText,
  formatAssetCodeDisplay,
  isValidAssetCode,
  normalizeEnglishUpper,
  normalizeThaiLicensePlate,
  stripAssetCodeDigits,
} from '@/lib/vehicleFormUtils';
import { ThaiDatePicker } from '@/components/common/ThaiDatePicker';
import { FORM_BODY_FONT_PX } from '@/features/vehicle-print/vehiclePrintUtils';
import { validateImageFile } from '@/services/driveBridgeService';

describe('Vehicle App v3.2 Overhaul — Utils, 3-Level DatePicker & 16pt Constant', () => {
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

  it('normalizes all standard vehicle plates to hyphen format (1กก-8888, กก-8888, 70-1234)', () => {
    expect(normalizeThaiLicensePlate('1กก8888')).toBe('1กก-8888');
    expect(normalizeThaiLicensePlate('1 กก 8888')).toBe('1กก-8888');
    expect(normalizeThaiLicensePlate('1กก   8888')).toBe('1กก-8888');
    expect(normalizeThaiLicensePlate('1กก 8888')).toBe('1กก-8888');
    expect(normalizeThaiLicensePlate('1กก-8888')).toBe('1กก-8888');
    expect(normalizeThaiLicensePlate('กก8888')).toBe('กก-8888');
    expect(normalizeThaiLicensePlate('อขท 888')).toBe('อขท-888');
    expect(normalizeThaiLicensePlate('70 1234')).toBe('70-1234');
    expect(normalizeThaiLicensePlate('70-1234')).toBe('70-1234');
    expect(normalizeThaiLicensePlate('')).toBe('');
  });

  it('enforces English uppercase for brand/model and 25-digit xxxx-xxxxxxxx-xxxxxxxx-xxxxx asset_code', () => {
    expect(containsThaiText('โตโยต้า')).toBe(true);
    expect(containsThaiText('Toyota Fortuner')).toBe(false);
    expect(normalizeEnglishUpper('  toyota  hilux vigo ')).toBe('TOYOTA HILUX VIGO');

    const raw25 = '2569151001000501150800001';
    expect(formatAssetCodeDisplay(raw25)).toBe('2569-15100100-05011508-00001');
    expect(stripAssetCodeDigits('2569-15100100-05011508-00001')).toBe(raw25);
    expect(isValidAssetCode('')).toBe(true);
    expect(isValidAssetCode(raw25)).toBe(true);
    expect(isValidAssetCode('2569-15100100-05011508-00001')).toBe(true);
    expect(isValidAssetCode('256915100100')).toBe(false);
  });

  it('validates vehicle photo files strictly as JPG/PNG (rejecting PDF) and uses 34px proportional Sarabun for official forms', () => {
    expect(FORM_BODY_FONT_PX).toBe(34);
    const pdfFile = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    const jpgFile = new File(['img'], 'car.jpg', { type: 'image/jpeg' });
    expect(validateImageFile(pdfFile).valid).toBe(false);
    expect(validateImageFile(jpgFile).valid).toBe(true);
  });

  it('ThaiDatePicker opens at Day View first (no พ.ศ. prefix) and supports Day -> Year -> Month -> Day drill-down', () => {
    const onChange = vi.fn();
    act(() => {
      root.render(
        React.createElement(ThaiDatePicker, {
          value: '2026-12-02',
          onChange,
        })
      );
    });

    const input = container.querySelector('input') as HTMLInputElement;
    expect(input.value).toBe('02/12/2569');

    // Click input -> opens Day View directly for December 2569 with NO "พ.ศ." prefix
    act(() => {
      input.click();
    });

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).not.toContain('พ.ศ.');
    expect(dialog.textContent).toContain('ธันวาคม');
    expect(dialog.textContent).toContain('2569');
    expect(dialog.textContent).toContain('อา');

    // Click year header button "2569" -> transitions to Year View (2566 - 2570)
    const yearHeaderBtn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '2569'
    ) as HTMLButtonElement;
    expect(yearHeaderBtn).toBeTruthy();
    act(() => {
      yearHeaderBtn.click();
    });

    // Click year 2570 -> transitions to Month View (12 Thai months)
    const year2570Btn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '2570'
    ) as HTMLButtonElement;
    expect(year2570Btn).toBeTruthy();
    act(() => {
      year2570Btn.click();
    });
    expect(dialog.textContent).toContain('มกราคม');
    expect(dialog.textContent).toContain('ธันวาคม');

    // Click month มีนาคม -> transitions to Day View
    const marBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('มีนาคม')
    ) as HTMLButtonElement;
    expect(marBtn).toBeTruthy();
    act(() => {
      marBtn.click();
    });

    // Click day 15 -> commits 2027-03-15 and closes popover
    const day15Btn = Array.from(dialog.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '15'
    ) as HTMLButtonElement;
    expect(day15Btn).toBeTruthy();
    act(() => {
      day15Btn.click();
    });

    expect(onChange).toHaveBeenCalledWith('2027-03-15');
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
});
