import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { vehicleService } from '@/services/vehicleService';
import {
  driveBridgeService,
  extractGoogleDriveId,
  isValidGasExecUrl,
} from '@/services/driveBridgeService';
import { QUERY_KEYS } from '@/lib/queryClient';
import { useUiStore } from '@/stores/useUiStore';
import { confirmDialog } from '@/stores/useConfirmStore';
import type { AppSettingRow } from '@/types/vehicle.types';

type VerifyState = {
  status: 'idle' | 'testing' | 'ok' | 'error';
  message?: string;
  verifiedValue?: string;
};

interface SettingsGoogleDriveTabProps {
  settingsRows: AppSettingRow[];
}

const DRIVE_KEYS = [
  {
    key: 'gas_drive_bridge_url',
    label: 'ลิงก์ Google Apps Script Web App (ลงท้ายด้วย /exec)',
    placeholder: 'https://script.google.com/macros/s/AKfycb.../exec',
    hint: 'รองรับทั้ง docs/gas-drive-bridge/Code.gs v2.1.0 (Deploy แยก) และ Portal SSO-VR DriveStorageBridge.gs v2.8.0 (ใช้ร่วมกัน)',
    isScriptUrl: true,
  },
  {
    key: 'activity_folder_id',
    label: 'โฟลเดอร์เก็บไฟล์หลักฐานต่อภาษี / ซ่อมบำรุง (Google Drive Folder URL หรือ ID)',
    placeholder: 'https://drive.google.com/drive/folders/... หรือวาง Folder ID',
    hint: 'จัดเก็บแบบซับโฟลเดอร์ 2 ชั้น: ชั้นที่ 1 = ทะเบียนรถ / หมายเลขใบอนุญาต → ชั้นที่ 2 = วันเดือนปีที่บันทึก (DD-MM-พ.ศ.)',
    isScriptUrl: false,
  },
  {
    key: 'vessel_license_folder_id',
    label: 'โฟลเดอร์เก็บใบอนุญาตใช้เรือราชการ (Google Drive Folder URL หรือ ID)',
    placeholder: 'https://drive.google.com/drive/folders/... หรือวาง Folder ID',
    hint: 'จัดเก็บแบบซับโฟลเดอร์ 2 ชั้น: ชั้นที่ 1 = หมายเลขใบอนุญาตใช้เรือ (หรือชื่อเรือ) → ชั้นที่ 2 = วันเดือนปีที่บันทึก (DD-MM-พ.ศ.)',
    isScriptUrl: false,
  },
  {
    key: 'vehicle_photo_folder_id',
    label: 'โฟลเดอร์รูปยานพาหนะ (Google Drive Folder URL หรือ ID)',
    placeholder: 'https://drive.google.com/drive/folders/... หรือวาง Folder ID',
    hint: 'จัดเก็บแบบซับโฟลเดอร์ 2 ชั้น: ชั้นที่ 1 = ทะเบียนรถ / ชื่อเรือ / หมายเลขเสาผูกเรือ → ชั้นที่ 2 = วันเดือนปีที่บันทึก (DD-MM-พ.ศ.)',
    isScriptUrl: false,
  },
] as const;

export function SettingsGoogleDriveTab({ settingsRows }: SettingsGoogleDriveTabProps) {
  const qc = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);

  const [draft, setDraft] = useState<Record<string, string>>({
    gas_drive_bridge_url: '',
    activity_folder_id: '',
    vessel_license_folder_id: '',
    vehicle_photo_folder_id: '',
  });
  const [verifyStates, setVerifyStates] = useState<Record<string, VerifyState>>({});
  const [saving, setSaving] = useState(false);
  const [testingAll, setTestingAll] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const savedMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const r of settingsRows) m[r.key] = r.value ?? '';
    return m;
  }, [settingsRows]);

  const hydratedRef = useRef(false);
  const dirtyKeys = useMemo(
    () =>
      DRIVE_KEYS.filter((item) => (draft[item.key] ?? '').trim() !== (savedMap[item.key] ?? '').trim()).map(
        (i) => i.key
      ),
    [draft, savedMap]
  );
  const hasDirtyRef = useRef(false);
  hasDirtyRef.current = dirtyKeys.length > 0;

  useEffect(() => {
    if (settingsRows.length === 0) return;
    if (hydratedRef.current && hasDirtyRef.current) return;
    hydratedRef.current = true;
    const nextDraft = {
      gas_drive_bridge_url: savedMap.gas_drive_bridge_url ?? '',
      activity_folder_id: savedMap.activity_folder_id ?? '',
      vessel_license_folder_id: savedMap.vessel_license_folder_id ?? '',
      vehicle_photo_folder_id: savedMap.vehicle_photo_folder_id ?? '',
    };
    setDraft((prev) => {
      if (
        prev.gas_drive_bridge_url === nextDraft.gas_drive_bridge_url &&
        prev.activity_folder_id === nextDraft.activity_folder_id &&
        prev.vessel_license_folder_id === nextDraft.vessel_license_folder_id &&
        prev.vehicle_photo_folder_id === nextDraft.vehicle_photo_folder_id
      ) {
        return prev;
      }
      return nextDraft;
    });
  }, [settingsRows, savedMap]);

  const scriptUrl = (draft.gas_drive_bridge_url ?? '').trim();
  const scriptFormatValid = !scriptUrl || isValidGasExecUrl(scriptUrl);

  const runVerifyKey = async (key: string, silent = false): Promise<boolean> => {
    const val = (draft[key] ?? '').trim();
    setVerifyStates((prev) => ({ ...prev, [key]: { status: 'testing' } }));
    const res =
      key === 'gas_drive_bridge_url'
        ? await driveBridgeService.verifyBridgePing(val)
        : await driveBridgeService.testFolderLink({
            bridgeUrl: scriptUrl,
            folderIdOrUrl: val,
          });

    setVerifyStates((prev) => ({
      ...prev,
      [key]: {
        status: res.ok ? 'ok' : 'error',
        message: res.message,
        verifiedValue: res.ok ? val : undefined,
      },
    }));
    if (!silent) {
      showToast(res.message, res.ok ? 'success' : 'error');
    }
    return res.ok;
  };

  const handleTestAll = async () => {
    if (!scriptUrl) {
      showToast('กรุณากรอกลิงก์ Google Apps Script Web App (/exec) ก่อนทดสอบ', 'warning');
      return;
    }
    setTestingAll(true);
    try {
      const pingOk = await runVerifyKey('gas_drive_bridge_url', true);
      if (!pingOk) {
        showToast('เชื่อมต่อ GAS Web App ไม่สำเร็จ กรุณาตรวจสอบคำแนะนำด้านล่างช่องกรอก', 'error');
        return;
      }
      const folderKeys = [
        'activity_folder_id',
        'vessel_license_folder_id',
        'vehicle_photo_folder_id',
      ].filter((k) => (draft[k] ?? '').trim().length > 0);
      let allFoldersOk = true;
      for (const fk of folderKeys) {
        const ok = await runVerifyKey(fk, true);
        if (!ok) allFoldersOk = false;
      }
      showToast(
        allFoldersOk
          ? `ทดสอบเชื่อมต่อสำเร็จครบทั้งหมด (${1 + folderKeys.length} รายการ)`
          : 'GAS Web App เชื่อมต่อได้ แต่มีโฟลเดอร์บางรายการที่ตรวจสอบไม่ผ่าน',
        allFoldersOk ? 'success' : 'warning'
      );
    } finally {
      setTestingAll(false);
    }
  };

  const handleDiscard = () => {
    setDraft({
      gas_drive_bridge_url: savedMap.gas_drive_bridge_url ?? '',
      activity_folder_id: savedMap.activity_folder_id ?? '',
      vessel_license_folder_id: savedMap.vessel_license_folder_id ?? '',
      vehicle_photo_folder_id: savedMap.vehicle_photo_folder_id ?? '',
    });
    setVerifyStates({});
    showToast('ยกเลิกการแก้ไขและคืนค่าเดิมแล้ว', 'info');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dirtyKeys.length === 0) {
      showToast('ยังไม่มีรายการที่แก้ไขในแท็บ Google Drive Bridge', 'info');
      return;
    }

    const actFolder = (draft.activity_folder_id ?? '').trim();
    const vesselFolder = (draft.vessel_license_folder_id ?? '').trim();
    const photoFolder = (draft.vehicle_photo_folder_id ?? '').trim();

    if ((actFolder || vesselFolder || photoFolder) && !scriptUrl) {
      showToast('กรุณากรอกลิงก์ Google Apps Script Web App (/exec) ก่อนบันทึกโฟลเดอร์', 'error');
      return;
    }

    if (scriptUrl && !isValidGasExecUrl(scriptUrl)) {
      showToast('รูปแบบลิงก์ Google Apps Script ไม่ถูกต้อง (ต้องลงท้ายด้วย /exec)', 'error');
      return;
    }

    // Require verification for every dirty non-empty key, AND if script URL changed,
    // also require re-verifying any non-empty folders so the new script is proven to access them!
    const scriptChanged = dirtyKeys.includes('gas_drive_bridge_url') && Boolean(scriptUrl);
    const keysNeedingVerify = new Set<string>(dirtyKeys);
    if (scriptChanged) {
      if (actFolder) keysNeedingVerify.add('activity_folder_id');
      if (vesselFolder) keysNeedingVerify.add('vessel_license_folder_id');
      if (photoFolder) keysNeedingVerify.add('vehicle_photo_folder_id');
    }

    for (const key of keysNeedingVerify) {
      const val = (draft[key] ?? '').trim();
      if (!val) continue; // Allow intentionally clearing a value
      const vState = verifyStates[key];
      if (vState?.status !== 'ok' || vState.verifiedValue !== val) {
        const meta = DRIVE_KEYS.find((k) => k.key === key);
        showToast(
          `กรุณากดปุ่ม "${meta?.isScriptUrl ? 'ตรวจสอบการเชื่อมต่อ' : 'ตรวจสอบโฟลเดอร์'}" ให้ผ่านก่อนบันทึก (${meta?.label})`,
          'warning'
        );
        return;
      }
    }

    const changes = DRIVE_KEYS.filter((item) => dirtyKeys.includes(item.key)).map((item) => ({
      key: item.key,
      label: item.label,
      oldVal: savedMap[item.key] ?? '',
      newVal: (draft[item.key] ?? '').trim(),
    }));

    const confirmed = await confirmDialog({
      variant: 'emerald',
      icon: 'fa-brands fa-google-drive',
      title: 'ยืนยันการบันทึกตั้งค่า Google Drive Bridge',
      subtitle: `ตรวจสอบรายการที่เปลี่ยนแปลงทั้งหมด ${changes.length} รายการ`,
      confirmText: 'ยืนยันบันทึก',
      cancelText: 'ยกเลิก',
      maxWidth: 'lg',
      changes: changes.map((c) => ({
        label: c.label,
        keyName: c.key,
        oldValue: c.oldVal,
        newValue: c.newVal,
        monospace: true,
      })),
    });
    if (!confirmed) return;

    setSaving(true);
    try {
      await vehicleService.updateSettings(
        changes.map((c) => ({
          key: c.key,
          value: c.newVal,
          description: c.label,
          setting_group: 'storage',
        }))
      );
      setDraft({
        gas_drive_bridge_url: (draft.gas_drive_bridge_url ?? '').trim(),
        activity_folder_id: (draft.activity_folder_id ?? '').trim(),
        vessel_license_folder_id: (draft.vessel_license_folder_id ?? '').trim(),
        vehicle_photo_folder_id: (draft.vehicle_photo_folder_id ?? '').trim(),
      });
      showToast('บันทึกตั้งค่า Google Drive Bridge เรียบร้อยแล้ว', 'success');
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.settings }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.schemaHealth }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.auditLogs }),
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ', 'error');
    } finally {
      setSaving(false);
    }
  };

  const renderBadge = (key: string, val: string, isScriptUrl: boolean) => {
    const trimmed = val.trim();
    const st = verifyStates[key];
    if (st?.status === 'testing') {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300">
          กำลังตรวจสอบ...
        </span>
      );
    }
    if (st?.status === 'ok' && st.verifiedValue === trimmed && trimmed) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          <i className="fa-solid fa-circle-check mr-1" />
          ตรวจสอบผ่านแล้ว
        </span>
      );
    }
    if (st?.status === 'error') {
      const formatBad = isScriptUrl
        ? Boolean(trimmed && !isValidGasExecUrl(trimmed))
        : Boolean(trimmed && !extractGoogleDriveId(trimmed));
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300">
          <i className="fa-solid fa-circle-xmark mr-1" />
          {formatBad ? 'รูปแบบลิงก์ไม่ถูกต้อง' : 'เชื่อมต่อไม่สำเร็จ'}
        </span>
      );
    }
    if (!trimmed) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
          ยังไม่ตั้งค่า
        </span>
      );
    }
    if (isScriptUrl && !isValidGasExecUrl(trimmed)) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300">
          ต้องลงท้ายด้วย /exec
        </span>
      );
    }
    if (!isScriptUrl && !extractGoogleDriveId(trimmed)) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-700 dark:text-rose-300">
          ไม่พบ Folder ID
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
        กรอกค่าแล้ว (รอยืนยัน)
      </span>
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-5">
      <div className="rounded-2xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200 dark:border-sky-900/60 p-4 text-xs text-sky-900 dark:text-sky-200 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-extrabold flex items-center gap-2">
            <i className="fa-brands fa-google-drive text-sm" />
            มาตรฐานการเชื่อมต่อ Google Drive Bridge &amp; ซับโฟลเดอร์ 2 ชั้น
          </p>
          <button
            type="button"
            onClick={() => setGuideOpen((prev) => !prev)}
            className="text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:underline"
          >
            <i className={`fa-solid fa-chevron-${guideOpen ? 'up' : 'down'} mr-1`} />
            {guideOpen ? 'ซ่อนวิธี Deploy GAS' : 'ดูวิธี Deploy & แก้ Failed to fetch'}
          </button>
        </div>

        <p className="leading-relaxed opacity-90">
          โครงสร้างจัดเก็บไฟล์อัตโนมัติ:{' '}
          <code>Root Folder</code> → <strong>ชั้นที่ 1: ทะเบียนรถ / หมายเลขใบอนุญาต</strong> →{' '}
          <strong>ชั้นที่ 2: วันเดือนปีที่บันทึกข้อมูล (DD-MM-พ.ศ. เวลาไทย)</strong> → <code>ไฟล์แนบ</code>
        </p>

        {guideOpen && (
          <div className="mt-2 rounded-xl bg-white/80 dark:bg-[#1B1430]/70 border border-sky-200/80 dark:border-sky-800/60 p-3 space-y-1.5 text-[11px] leading-relaxed">
            <p className="font-bold text-slate-800 dark:text-white">
              ขั้นตอน Deploy Google Apps Script ให้เชื่อมต่อได้ 100% (ไม่ติด CORS / Failed to fetch):
            </p>
            <ol className="list-decimal pl-4 space-y-1 text-slate-700 dark:text-slate-300">
              <li>
                นำโค้ดล่าสุดจาก <code>docs/gas-drive-bridge/Code.gs</code> (v2.1.0) หรือ{' '}
                <code>Portal SSO-VR/gas/DriveStorageBridge.gs</code> (v2.8.0) ไปวางใน Apps Script Editor แล้วบันทึก
              </li>
              <li>
                เลือก <strong>Deploy → Manage deployments → Edit → New version</strong> (หรือ New deployment → Web app)
              </li>
              <li>
                ตั้ง <strong>Execute as: Me</strong> และ <strong>Who has access: Anyone (ทุกคน)</strong> แล้วกด Authorize สิทธิ์ DriveApp
              </li>
              <li>
                คัดลอก URL ที่ลงท้ายด้วย <code>/exec</code> มาวางในช่องแรกแล้วกด <strong>ทดสอบทั้งหมด</strong>
              </li>
            </ol>
          </div>
        )}
      </div>

      <section className="rounded-2xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] overflow-hidden">
        <div className="px-5 py-3.5 bg-[#FAF8FF] dark:bg-[#251C42] border-b border-[#E4DCF5] dark:border-[#3B2D66] flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-extrabold text-[#6D28D9] dark:text-violet-300">
            <i className="fa-solid fa-hard-drive" />
            <span>Google Drive Bridge &amp; โฟลเดอร์จัดเก็บเอกสาร</span>
          </span>
          <button
            type="button"
            disabled={testingAll || !scriptUrl}
            onClick={() => void handleTestAll()}
            className="bma-btn-outline text-xs py-1.5"
          >
            <i className={`fa-solid ${testingAll ? 'fa-spinner fa-spin' : 'fa-bolt'}`} />
            <span>{testingAll ? 'กำลังทดสอบ...' : 'ทดสอบทั้งหมด'}</span>
          </button>
        </div>

        <div className="p-5 space-y-5">
          {DRIVE_KEYS.map((item) => {
            const val = draft[item.key] ?? '';
            const state = verifyStates[item.key];
            const isDirty = val.trim() !== (savedMap[item.key] ?? '').trim();

            return (
              <div key={item.key} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={`drive-${item.key}`} className="bma-label mb-0">
                    {item.label}
                  </label>
                  <div className="flex items-center gap-2">
                    {isDirty && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                        มีการแก้ไข
                      </span>
                    )}
                    {renderBadge(item.key, val, item.isScriptUrl)}
                    <code className="text-[11px] text-slate-400">{item.key}</code>
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  <input
                    id={`drive-${item.key}`}
                    type="text"
                    value={val}
                    onChange={(e) => {
                      const next = e.target.value;
                      setDraft((prev) => ({ ...prev, [item.key]: next }));
                      if (item.isScriptUrl) {
                        // Editing the GAS URL invalidates verification of ALL folders too
                        setVerifyStates({
                          gas_drive_bridge_url: { status: 'idle' },
                          activity_folder_id: { status: 'idle' },
                          vessel_license_folder_id: { status: 'idle' },
                          vehicle_photo_folder_id: { status: 'idle' },
                        });
                      } else {
                        setVerifyStates((prev) => ({ ...prev, [item.key]: { status: 'idle' } }));
                      }
                    }}
                    placeholder={item.placeholder}
                    className={`bma-input flex-1 font-mono text-xs ${
                      item.isScriptUrl && !scriptFormatValid
                        ? 'border-rose-400 focus:border-rose-500'
                        : ''
                    }`}
                  />
                  <button
                    type="button"
                    disabled={state?.status === 'testing' || testingAll || !val.trim()}
                    onClick={() => void runVerifyKey(item.key)}
                    className="bma-btn-outline text-xs shrink-0"
                  >
                    <i
                      className={`fa-solid ${
                        state?.status === 'testing'
                          ? 'fa-spinner fa-spin'
                          : state?.status === 'ok'
                            ? 'fa-circle-check text-emerald-600'
                            : state?.status === 'error'
                              ? 'fa-circle-xmark text-rose-600'
                              : 'fa-plug'
                      }`}
                    />
                    <span>{item.isScriptUrl ? 'ตรวจสอบการเชื่อมต่อ' : 'ตรวจสอบโฟลเดอร์'}</span>
                  </button>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.hint}</p>

                {state?.message && (
                  <p
                    className={`text-[11px] font-semibold leading-relaxed ${
                      state.status === 'ok'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {state.message}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {dirtyKeys.length > 0 && (
          <>
            <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
              มีรายการที่ยังไม่ได้บันทึก {dirtyKeys.length} รายการ
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={handleDiscard}
              className="bma-btn-outline text-xs"
            >
              <i className="fa-solid fa-rotate-left" />
              <span>ยกเลิกการแก้ไข</span>
            </button>
          </>
        )}
        <button
          type="submit"
          disabled={saving || dirtyKeys.length === 0}
          className="bma-btn-primary"
        >
          <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`} />
          <span>{saving ? 'กำลังบันทึก...' : 'บันทึกตั้งค่า Google Drive Bridge'}</span>
        </button>
      </div>
    </form>
  );
}
