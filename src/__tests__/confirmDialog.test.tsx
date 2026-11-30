import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { confirmDialog, useConfirmStore } from '@/stores/useConfirmStore';

describe('Native React + Tailwind CSS ConfirmDialog (Headerless Unified Card)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    useConfirmStore.setState({ current: null });
    document.body.classList.remove('bma-modal-open');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<ConfirmDialog />);
    });
  });

  afterEach(() => {
    useConfirmStore.getState().respond(false);
    act(() => root.unmount());
    container.remove();
    document.body.classList.remove('bma-modal-open');
  });

  it('renders emerald Save Diff cards (normal + monospace URLs) and resolves true on confirm', async () => {
    let resolved: boolean | null = null;
    act(() => {
      void confirmDialog({
        variant: 'emerald',
        icon: 'fa-brands fa-google-drive',
        title: 'ยืนยันการบันทึกตั้งค่า Google Drive Bridge',
        subtitle: 'ตรวจสอบรายการที่เปลี่ยนแปลงทั้งหมด 2 รายการ',
        confirmText: 'ยืนยันบันทึก',
        cancelText: 'ยกเลิก',
        changes: [
          {
            label: 'ลิงก์ GAS Web App',
            keyName: 'gas_drive_bridge_url',
            oldValue: '',
            newValue: 'https://script.google.com/macros/s/AKfycbxTest/exec',
            monospace: true,
          },
          {
            label: 'ชื่อหน่วยงานหลัก',
            keyName: 'report_header_org',
            oldValue: 'สำนักเทศกิจ กรุงเทพมหานคร',
            newValue: 'สำนักเทศกิจ',
          },
        ],
      }).then((val) => {
        resolved = val;
      });
    });

    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('ยืนยันการบันทึกตั้งค่า Google Drive Bridge');
    expect(dialog?.textContent).toContain('(ว่าง)');
    expect(dialog?.textContent).toContain('https://script.google.com/macros/s/AKfycbxTest/exec');
    expect(dialog?.textContent).toContain('สำนักเทศกิจ กรุงเทพมหานคร');
    expect(document.body.classList.contains('bma-modal-open')).toBe(true);

    const confirmBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('ยืนยันบันทึก')
    )!;
    expect(confirmBtn).toBeTruthy();
    await act(async () => {
      confirmBtn.click();
    });

    expect(resolved).toBe(true);
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.body.classList.contains('bma-modal-open')).toBe(false);
  });

  it('renders danger Delete dialog with targetCard & warningNote, auto-focuses Cancel, and resolves false on Escape', async () => {
    let resolved: boolean | null = null;
    act(() => {
      void confirmDialog({
        variant: 'danger',
        title: 'ยืนยันการลบข้อมูลยานพาหนะ',
        subtitle: 'การดำเนินการนี้ไม่สามารถย้อนกลับได้',
        confirmText: 'ยืนยันลบข้อมูล',
        cancelText: 'ยกเลิก',
        targetCard: {
          icon: 'fa-car-side',
          title: '1กข 1234 กรุงเทพมหานคร',
          badge: 'VH0012',
          subtitle: 'รถยนต์ · ฝ่ายบริหารงานทั่วไป',
        },
        warningNote: {
          tone: 'danger',
          text: 'ประวัติกิจกรรมทั้งหมดจะถูกลบไปด้วย',
        },
      }).then((val) => {
        resolved = val;
      });
    });

    const dialog = document.body.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain('1กข 1234 กรุงเทพมหานคร');
    expect(dialog?.textContent).toContain('VH0012');
    expect(dialog?.textContent).toContain('ประวัติกิจกรรมทั้งหมดจะถูกลบไปด้วย');

    // Safety check: Cancel button must receive default focus on destructive dialogs
    const cancelBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'ยกเลิก'
    );
    expect(document.activeElement).toBe(cancelBtn);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(resolved).toBe(false);
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('renders centered logout dialog with userCard, safely escapes untrusted XSS text, and handles backdrop dismiss', async () => {
    let resolved: boolean | null = null;
    const xssPayload = '<img src=x onerror="window.__xss=1">';

    act(() => {
      void confirmDialog({
        variant: 'logout',
        title: 'ยืนยันการออกจากระบบ',
        subtitle: 'คุณต้องการออกจากระบบยานพาหนะในขณะนี้ใช่หรือไม่?',
        confirmText: 'ออกจากระบบ',
        cancelText: 'อยู่ในระบบต่อ',
        userCard: {
          initials: 'นว',
          name: `นายทดสอบ ${xssPayload}`,
          role: 'SuperAdmin',
          org: 'ฝ่ายบริหารงานทั่วไป',
        },
        warningNote: {
          tone: 'info',
          text: 'ระบบจะล้างโทเคนเซสชันในแท็บนี้อย่างปลอดภัย',
        },
      }).then((val) => {
        resolved = val;
      });
    });

    const dialog = document.body.querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('นายทดสอบ');
    expect(dialog.textContent).toContain('SuperAdmin');
    // Zero injected <img> tags from untrusted input
    expect(dialog.querySelector('img')).toBeNull();

    // Auto-focus on "อยู่ในระบบต่อ"
    const stayBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('อยู่ในระบบต่อ')
    );
    expect(document.activeElement).toBe(stayBtn);

    // Click backdrop directly -> resolves false
    await act(async () => {
      dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(resolved).toBe(false);
  });

  it('resolves a previous pending confirmation to false if superseded by a new confirmDialog call', async () => {
    let firstResult: boolean | null = null;
    let secondResult: boolean | null = null;

    act(() => {
      void confirmDialog({ title: 'Dialog 1' }).then((v) => {
        firstResult = v;
      });
      void confirmDialog({ title: 'Dialog 2', confirmText: 'ตกลง' }).then((v) => {
        secondResult = v;
      });
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(firstResult).toBe(false);

    const okBtn = Array.from(document.body.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'ตกลง'
    )!;
    await act(async () => {
      okBtn.click();
    });
    expect(secondResult).toBe(true);
  });
});
