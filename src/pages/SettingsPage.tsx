import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Swal from 'sweetalert2';
import { vehicleService } from '@/services/vehicleService';
import { MAX_DRIVE_BRIDGE_FILE_MB } from '@/services/driveBridgeService';
import { QUERY_KEYS } from '@/lib/queryClient';
import { formatThaiDateTime } from '@/lib/thaiDate';
import { escapeHtml } from '@/lib/htmlUtils';
import { useOptionalTheme } from '@/contexts/ThemeContext';
import { useUiStore } from '@/stores/useUiStore';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { SettingsGoogleDriveTab } from '@/components/settings/SettingsGoogleDriveTab';
import { SettingsVehicleTypesTab } from '@/components/settings/SettingsVehicleTypesTab';
import type { AppSettingRow, AuditLogRow } from '@/types/vehicle.types';

type SettingsTabId = 'general' | 'gdrive' | 'vehicle_types' | 'health' | 'audit';

const GROUP_LABELS: Record<string, { title: string; icon: string }> = {
  general: { title: 'ตั้งค่าทั่วไป การแจ้งเตือน และขีดจำกัดการแสดงผล (General)', icon: 'fa-sliders' },
  report: { title: 'ตั้งค่าหัวเอกสารรายงาน PDF / Excel (Report)', icon: 'fa-file-pdf' },
};

const GENERAL_SETTING_CATALOG: Array<{
  key: string;
  defaultValue: string;
  description: string;
  setting_group: 'general' | 'report';
}> = [
  {
    key: 'app_display_name',
    defaultValue: 'ระบบต่อภาษีและใบอนุญาตยานพาหนะราชการ',
    description: 'ชื่อเว็บแอปที่แสดงใน Sidebar และหัวเอกสารรายงาน',
    setting_group: 'general',
  },
  {
    key: 'warning_days_before',
    defaultValue: '45',
    description: 'จำนวนวันก่อนหมดอายุที่ให้ขึ้นสถานะกำลังจะขาดต่ออายุ',
    setting_group: 'general',
  },
  {
    key: 'max_file_mb',
    defaultValue: '10',
    description: 'ขนาดไฟล์แนบสูงสุด (MB) สำหรับเอกสารหลักฐานและใบอนุญาตเรือ',
    setting_group: 'general',
  },
  {
    key: 'default_theme',
    defaultValue: 'light',
    description: 'ธีมเริ่มต้นของระบบ (light / dark)',
    setting_group: 'general',
  },
  {
    key: 'default_province',
    defaultValue: 'กรุงเทพมหานคร',
    description: 'จังหวัดเริ่มต้นเมื่อเพิ่มรถราชการใหม่',
    setting_group: 'general',
  },
  {
    key: 'dashboard_tracking_limit',
    defaultValue: '15',
    description: 'จำนวนรายการสูงสุดในคิวติดตามเร่งด่วนบนหน้าภาพรวม (Dashboard)',
    setting_group: 'general',
  },
  {
    key: 'dashboard_recent_limit',
    defaultValue: '5',
    description: 'จำนวนรายการประวัติกิจกรรมล่าสุดที่แสดงบนหน้าภาพรวม (Dashboard)',
    setting_group: 'general',
  },
  {
    key: 'activities_page_size',
    defaultValue: '10',
    description: 'จำนวนรายการประวัติกิจกรรมต่อหน้า',
    setting_group: 'general',
  },
  {
    key: 'notification_max_items',
    defaultValue: '30',
    description: 'จำนวนรายการแจ้งเตือนสูงสุดในกระดิ่งแจ้งเตือน',
    setting_group: 'general',
  },
  {
    key: 'notify_maintenance_status',
    defaultValue: 'true',
    description: 'แจ้งเตือนยานพาหนะที่อยู่ระหว่างซ่อมบำรุงในกระดิ่งแจ้งเตือน (true / false)',
    setting_group: 'general',
  },
  {
    key: 'report_header_org',
    defaultValue: 'สำนักเทศกิจ กรุงเทพมหานคร',
    description: 'ชื่อหน่วยงานหลักบนหัวกระดาษรายงาน PDF',
    setting_group: 'report',
  },
  {
    key: 'report_header_sub',
    defaultValue: 'สำนักงานตรวจและบังคับการ',
    description: 'ชื่อหน่วยงานรองบนหัวกระดาษรายงาน PDF',
    setting_group: 'report',
  },
];

const REQUIRED_TEXT_LABELS: Record<string, string> = {
  app_display_name: 'ชื่อเว็บแอปที่แสดงในระบบ',
  default_province: 'จังหวัดเริ่มต้น',
  report_header_org: 'ชื่อหน่วยงานหลักบนหัวรายงาน',
};

const INTEGER_RANGES: Record<string, { min: number; max: number; unit: string; label: string }> = {
  warning_days_before: { min: 1, max: 365, unit: 'วัน', label: 'จำนวนวันแจ้งเตือนล่วงหน้า' },
  max_file_mb: { min: 1, max: MAX_DRIVE_BRIDGE_FILE_MB, unit: 'MB', label: 'ขนาดไฟล์สูงสุด' },
  dashboard_tracking_limit: { min: 5, max: 100, unit: 'รายการ', label: 'จำนวนรายการคิวติดตามบน Dashboard' },
  dashboard_recent_limit: { min: 3, max: 50, unit: 'รายการ', label: 'จำนวนกิจกรรมล่าสุดบน Dashboard' },
  activities_page_size: { min: 5, max: 100, unit: 'รายการ/หน้า', label: 'จำนวนรายการประวัติกิจกรรมต่อหน้า' },
  notification_max_items: { min: 5, max: 100, unit: 'รายการ', label: 'จำนวนรายการแจ้งเตือนสูงสุดในกระดิ่ง' },
};

const BOOLEAN_KEYS = new Set(['notify_maintenance_status']);
const EMPTY_SETTINGS: AppSettingRow[] = [];
const EMPTY_AUDIT_LOGS: AuditLogRow[] = [];

export function SettingsPage() {
  const qc = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);
  const themeCtx = useOptionalTheme();

  const [activeTab, setActiveTab] = useState<SettingsTabId>('general');
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [refreshingStatuses, setRefreshingStatuses] = useState(false);

  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('all');
  const [inspectingLog, setInspectingLog] = useState<AuditLogRow | null>(null);

  const {
    data: settings = EMPTY_SETTINGS,
    isLoading: loadingSettings,
    isError: settingsIsError,
    error: settingsError,
    refetch: refetchSettings,
  } = useQuery({
    queryKey: QUERY_KEYS.settings,
    queryFn: vehicleService.listSettings,
  });

  const {
    data: health,
    isError: healthIsError,
    error: healthError,
    isFetching: healthFetching,
    refetch: refetchHealth,
  } = useQuery({
    queryKey: QUERY_KEYS.schemaHealth,
    queryFn: vehicleService.getSchemaHealth,
    enabled: activeTab === 'health' || activeTab === 'general',
  });

  const {
    data: cronStatus,
    isError: cronIsError,
    error: cronError,
    isFetching: cronFetching,
    refetch: refetchCron,
  } = useQuery({
    queryKey: QUERY_KEYS.cronStatus,
    queryFn: vehicleService.getCronStatus,
    enabled: activeTab === 'health',
  });

  const {
    data: auditLogs = EMPTY_AUDIT_LOGS,
    isLoading: loadingAudit,
    isError: auditIsError,
    error: auditError,
    isFetching: auditFetching,
    refetch: refetchAudit,
  } = useQuery({
    queryKey: QUERY_KEYS.auditLogs,
    queryFn: () => vehicleService.listAuditLogs(150),
    enabled: activeTab === 'audit',
  });

  // Merge DB rows with canonical catalog so Tab 1 always renders all 12 general/report settings cleanly
  const generalAndReportSettings = useMemo<AppSettingRow[]>(() => {
    const dbByKey = new Map<string, AppSettingRow>();
    for (const row of settings) {
      if ((row.setting_group || 'general') !== 'storage') {
        dbByKey.set(row.key, row);
      }
    }

    const merged: AppSettingRow[] = [];
    const included = new Set<string>();
    for (const cat of GENERAL_SETTING_CATALOG) {
      const dbRow = dbByKey.get(cat.key);
      merged.push(
        dbRow ?? {
          key: cat.key,
          value: cat.defaultValue,
          description: cat.description,
          setting_group: cat.setting_group,
          updated_at: '',
        }
      );
      included.add(cat.key);
    }
    for (const row of settings) {
      if ((row.setting_group || 'general') !== 'storage' && !included.has(row.key)) {
        merged.push(row);
      }
    }
    return merged;
  }, [settings]);

  const changedEntries = useMemo(() => {
    const changes: Array<{
      key: string;
      description: string;
      setting_group: string;
      oldVal: string;
      newVal: string;
    }> = [];
    for (const s of generalAndReportSettings) {
      const oldVal = s.value ?? '';
      const newVal = draftValues[s.key] ?? oldVal;
      if (newVal !== oldVal) {
        changes.push({
          key: s.key,
          description: s.description || s.key,
          setting_group: s.setting_group || 'general',
          oldVal,
          newVal,
        });
      }
    }
    return changes;
  }, [generalAndReportSettings, draftValues]);

  // Dirty-guard prevents background React Query refetch from wiping in-progress edits
  const hydratedRef = useRef(false);
  const hasDirtyRef = useRef(false);
  hasDirtyRef.current = changedEntries.length > 0;

  useEffect(() => {
    if (generalAndReportSettings.length === 0) return;
    if (hydratedRef.current && hasDirtyRef.current) return;
    hydratedRef.current = true;
    const initial: Record<string, string> = {};
    for (const s of generalAndReportSettings) initial[s.key] = s.value ?? '';
    setDraftValues((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(initial);
      if (
        prevKeys.length === nextKeys.length &&
        nextKeys.every((k) => prev[k] === initial[k])
      ) {
        return prev;
      }
      return initial;
    });
  }, [generalAndReportSettings]);

  const groupedSettings = useMemo(() => {
    const groups = new Map<string, AppSettingRow[]>();
    for (const row of generalAndReportSettings) {
      const grp = row.setting_group || 'general';
      if (!groups.has(grp)) groups.set(grp, []);
      groups.get(grp)!.push(row);
    }
    return Array.from(groups.entries());
  }, [generalAndReportSettings]);

  const handleDiscardGeneral = () => {
    const resetMap: Record<string, string> = {};
    for (const s of generalAndReportSettings) resetMap[s.key] = s.value ?? '';
    setDraftValues(resetMap);
    showToast('ยกเลิกการแก้ไขและคืนค่าเดิมแล้ว', 'info');
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changedEntries.length === 0) {
      showToast('ยังไม่มีรายการที่แก้ไข', 'info');
      return;
    }

    // 1. Validate required text fields non-empty
    for (const c of changedEntries) {
      if (REQUIRED_TEXT_LABELS[c.key] && !c.newVal.trim()) {
        showToast(`กรุณาระบุ${REQUIRED_TEXT_LABELS[c.key]} (ห้ามเว้นว่าง)`, 'error');
        return;
      }
    }

    // 2. Strict integer validation
    for (const [key, rule] of Object.entries(INTEGER_RANGES)) {
      const raw = draftValues[key];
      if (raw === undefined) continue;
      const trimmed = raw.trim();
      const parsed = Number(trimmed);
      if (!/^\d+$/.test(trimmed) || !Number.isInteger(parsed) || parsed < rule.min || parsed > rule.max) {
        showToast(
          `${rule.label}ต้องเป็นจำนวนเต็มระหว่าง ${rule.min} - ${rule.max} ${rule.unit}`,
          'error'
        );
        return;
      }
    }

    const normalizedChanges = changedEntries.map((c) => {
      let normalized = c.newVal.trim();
      if (INTEGER_RANGES[c.key]) {
        normalized = String(Number(normalized));
      } else if (c.key === 'default_theme') {
        normalized = normalized.toLowerCase() === 'dark' ? 'dark' : 'light';
      } else if (BOOLEAN_KEYS.has(c.key)) {
        normalized = normalized.toLowerCase() === 'false' ? 'false' : 'true';
      }
      return { ...c, normalized };
    });

    const summaryHtml = normalizedChanges
      .map(
        (c) =>
          `<li style="margin-bottom:6px;text-align:left;"><strong>${escapeHtml(c.description)}</strong><br/><span style="color:#64748b;">เดิม:</span> ${escapeHtml(c.oldVal) || '(ว่าง)'}<br/><span style="color:#00744B;">ใหม่:</span> ${escapeHtml(c.normalized) || '(ว่าง)'}</li>`
      )
      .join('');

    const confirm = await Swal.fire({
      icon: 'question',
      title: 'ยืนยันการบันทึกการตั้งค่า?',
      html: `<ul style="padding-left:18px;font-size:13px;max-height:45vh;overflow:auto;">${summaryHtml}</ul>`,
      showCancelButton: true,
      confirmButtonText: 'ยืนยันบันทึก',
      cancelButtonText: 'ยกเลิก',
      confirmButtonColor: '#00744B',
      reverseButtons: true,
    });
    if (!confirm.isConfirmed) return;

    setSaving(true);
    try {
      const changedWarningDays = normalizedChanges.some((c) => c.key === 'warning_days_before');
      await vehicleService.updateSettings(
        normalizedChanges.map((c) => ({
          key: c.key,
          value: c.normalized,
          description: c.description,
          setting_group: c.setting_group,
        }))
      );

      // Sync normalized draft values immediately so dirty-guard never sticks (e.g. "060" -> "60")
      setDraftValues((prev) => {
        const next = { ...prev };
        for (const c of normalizedChanges) next[c.key] = c.normalized;
        return next;
      });

      if (changedWarningDays) {
        try {
          await vehicleService.refreshVehicleStatuses();
          showToast(
            `บันทึกการตั้งค่า ${normalizedChanges.length} รายการ และรีเฟรชสถานะยานพาหนะเรียบร้อยแล้ว`,
            'success'
          );
        } catch (refreshErr) {
          showToast(
            `บันทึกการตั้งค่าแล้ว แต่รีเฟรชสถานะอัตโนมัติไม่สำเร็จ: ${
              refreshErr instanceof Error ? refreshErr.message : 'กรุณากดปุ่มรีเฟรชสถานะด้วยตนเอง'
            }`,
            'warning'
          );
        }
      } else {
        showToast(`บันทึกการตั้งค่า ${normalizedChanges.length} รายการเรียบร้อยแล้ว`, 'success');
      }

      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.settings }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.vehicles }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.schemaHealth }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.auditLogs }),
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRefreshStatuses = async () => {
    setRefreshingStatuses(true);
    try {
      const updated = await vehicleService.refreshVehicleStatuses();
      showToast(
        updated > 0
          ? `รีเฟรชสถานะยานพาหนะสำเร็จ (อัปเดต ${updated} รายการ)`
          : 'สถานะยานพาหนะทั้งหมดเป็นปัจจุบันแล้ว',
        'success'
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: QUERY_KEYS.vehicles }),
        qc.invalidateQueries({ queryKey: QUERY_KEYS.auditLogs }),
        refetchHealth(),
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'รีเฟรชสถานะไม่สำเร็จ', 'error');
    } finally {
      setRefreshingStatuses(false);
    }
  };

  const handleRefetchHealth = async () => {
    const res = await refetchHealth();
    if (res.isError) {
      showToast(
        res.error instanceof Error ? res.error.message : 'ตรวจสอบสุขภาพฐานข้อมูลไม่สำเร็จ',
        'error'
      );
    } else {
      showToast('ตรวจสอบสุขภาพฐานข้อมูล Schema vehicleapp สำเร็จ', 'success');
    }
  };

  const handleRefetchCron = async () => {
    const res = await refetchCron();
    if (res.isError) {
      showToast(
        res.error instanceof Error ? res.error.message : 'ตรวจสอบสถานะ pg_cron ไม่สำเร็จ',
        'error'
      );
    } else {
      showToast('อัปเดตสถานะงานตั้งเวลา pg_cron แล้ว', 'success');
    }
  };

  const handleRefetchAudit = async () => {
    const res = await refetchAudit();
    if (res.isError) {
      showToast(
        res.error instanceof Error ? res.error.message : 'โหลด Audit Logs ไม่สำเร็จ',
        'error'
      );
    } else {
      showToast(`รีเฟรช Audit Logs แล้ว (${res.data?.length ?? 0} รายการ)`, 'success');
    }
  };

  const auditActions = useMemo(
    () => Array.from(new Set(auditLogs.map((l) => l.action))).sort(),
    [auditLogs]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
      if (!q) return true;
      const hay = [
        log.action,
        log.actor_name,
        log.entity_type,
        log.entity_id,
        JSON.stringify(log.payload || {}),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [auditLogs, auditSearch, auditActionFilter]);

  const tabs: Array<{ id: SettingsTabId; label: string; icon: string }> = [
    { id: 'general', label: '1. ตั้งค่าทั่วไป & แจ้งเตือน', icon: 'fa-sliders' },
    { id: 'gdrive', label: '2. Google Drive Bridge', icon: 'fa-hard-drive' },
    { id: 'vehicle_types', label: '3. ประเภทยานพาหนะ (Dropdown)', icon: 'fa-tags' },
    { id: 'health', label: '4. สุขภาพฐานข้อมูล & Cron', icon: 'fa-heart-pulse' },
    { id: 'audit', label: '5. บันทึกการใช้งาน (Audit Logs)', icon: 'fa-shield-halved' },
  ];

  return (
    <div className="space-y-6">
      {/* 5-Tab Navigation Bar (Portal SSO Standard) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200 dark:border-[#244737] p-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 ${
                activeTab === t.id
                  ? 'bg-gradient-to-r from-[#00744B] to-[#00A368] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
              }`}
            >
              <i className={`fa-solid ${t.icon}`} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={refreshingStatuses}
          onClick={() => void handleRefreshStatuses()}
          className="bma-btn-outline text-xs"
        >
          <i className={`fa-solid ${refreshingStatuses ? 'fa-spinner fa-spin' : 'fa-arrows-rotate'}`} />
          <span>รีเฟรชสถานะยานพาหนะทั้งระบบ</span>
        </button>
      </div>

      {/* Tab 1: General & Report Settings */}
      {activeTab === 'general' && (
        <form onSubmit={handleSaveSettings} className="space-y-5">
          {settingsIsError && (
            <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 p-4 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
              <span>
                <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                โหลดค่าตั้งค่าระบบไม่สำเร็จ:{' '}
                {settingsError instanceof Error ? settingsError.message : 'กรุณาลองใหม่อีกครั้ง'}
              </span>
              <button
                type="button"
                onClick={() => void refetchSettings()}
                className="bma-btn-outline text-xs py-1"
              >
                ลองใหม่
              </button>
            </div>
          )}

          {loadingSettings ? (
            <div className="rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200 dark:border-[#244737] py-12 text-center text-sm text-slate-400">
              <i className="fa-solid fa-spinner fa-spin mr-2" />
              กำลังโหลดพารามิเตอร์ตั้งค่าระบบ...
            </div>
          ) : (
            groupedSettings.map(([groupKey, rows]) => {
              const grpMeta = GROUP_LABELS[groupKey] || { title: groupKey, icon: 'fa-gear' };
              return (
                <section
                  key={groupKey}
                  className="rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200/80 dark:border-[#244737] overflow-hidden"
                >
                  <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#163024] border-b border-slate-200/80 dark:border-[#244737] flex items-center gap-2 text-sm font-extrabold text-[#00744B] dark:text-emerald-300">
                    <i className={`fa-solid ${grpMeta.icon}`} />
                    <span>{grpMeta.title}</span>
                  </div>

                  <div className="p-5 space-y-4">
                    {rows.map((row) => {
                      const val = draftValues[row.key] ?? row.value ?? '';
                      const isDirty = val !== (row.value ?? '');
                      const intRule = INTEGER_RANGES[row.key];
                      const normalizedTheme = val.trim().toLowerCase() === 'dark' ? 'dark' : 'light';

                      return (
                        <div key={row.key} className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label htmlFor={`setting-${row.key}`} className="bma-label mb-0">
                              {row.description || row.key}
                              {REQUIRED_TEXT_LABELS[row.key] && <span className="text-rose-500 ml-1">*</span>}
                            </label>
                            <div className="flex items-center gap-2">
                              {isDirty && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  มีการแก้ไข
                                </span>
                              )}
                              <code className="text-[11px] text-slate-400">{row.key}</code>
                            </div>
                          </div>

                          {row.key === 'default_theme' ? (
                            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                              <select
                                id={`setting-${row.key}`}
                                value={normalizedTheme}
                                onChange={(e) =>
                                  setDraftValues((prev) => ({ ...prev, [row.key]: e.target.value }))
                                }
                                className="bma-input flex-1"
                              >
                                <option value="light">โหมดสว่าง (light)</option>
                                <option value="dark">โหมดถนอมสายตา (dark)</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  themeCtx?.setTheme(normalizedTheme);
                                  showToast(
                                    `เปลี่ยนหน้าจอนี้เป็น${normalizedTheme === 'dark' ? 'โหมดถนอมสายตา' : 'โหมดสว่าง'}แล้ว`,
                                    'info'
                                  );
                                }}
                                className="bma-btn-outline text-xs shrink-0"
                              >
                                <i className="fa-solid fa-eye" />
                                <span>นำมาใช้กับหน้าจอนี้ทันที</span>
                              </button>
                            </div>
                          ) : BOOLEAN_KEYS.has(row.key) ? (
                            <select
                              id={`setting-${row.key}`}
                              value={val.trim().toLowerCase() === 'false' ? 'false' : 'true'}
                              onChange={(e) =>
                                setDraftValues((prev) => ({ ...prev, [row.key]: e.target.value }))
                              }
                              className="bma-input"
                            >
                              <option value="true">เปิดใช้งาน (true)</option>
                              <option value="false">ปิดใช้งาน (false)</option>
                            </select>
                          ) : (
                            <input
                              id={`setting-${row.key}`}
                              type={intRule ? 'number' : 'text'}
                              min={intRule?.min}
                              max={intRule?.max}
                              step={intRule ? 1 : undefined}
                              value={val}
                              onChange={(e) =>
                                setDraftValues((prev) => ({ ...prev, [row.key]: e.target.value }))
                              }
                              className="bma-input"
                            />
                          )}

                          {row.key === 'max_file_mb' && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              กำหนดได้สูงสุด {MAX_DRIVE_BRIDGE_FILE_MB} MB ตามเพดานการส่งไฟล์ของ GAS Google Drive Bridge
                            </p>
                          )}
                          {row.key === 'warning_days_before' && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              เมื่อบันทึกค่าใหม่ ระบบจะรีเฟรชสถานะยานพาหนะทั้งระบบให้อัตโนมัติ (1–365 วัน)
                            </p>
                          )}
                          {row.key === 'default_theme' && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              ใช้เป็นธีมเริ่มต้นสำหรับผู้ใช้งานที่ยังไม่เคยกดสลับธีมส่วนตัวในเบราว์เซอร์
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}

          <div className="flex flex-wrap items-center justify-end gap-3">
            {changedEntries.length > 0 && (
              <>
                <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                  มีรายการที่ยังไม่ได้บันทึก {changedEntries.length} รายการ
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDiscardGeneral}
                  className="bma-btn-outline text-xs"
                >
                  <i className="fa-solid fa-rotate-left" />
                  <span>ยกเลิกการแก้ไข</span>
                </button>
              </>
            )}
            <button
              type="submit"
              disabled={saving || changedEntries.length === 0}
              className="bma-btn-primary"
            >
              <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`} />
              <span>{saving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 2: Google Drive Bridge — kept mounted via CSS so tab switches never wipe drafts/verify states */}
      <div className={activeTab === 'gdrive' ? 'block' : 'hidden'}>
        <SettingsGoogleDriveTab settingsRows={settings} />
      </div>

      {/* Tab 3: Vehicle Types CRUD & Reorder */}
      {activeTab === 'vehicle_types' && <SettingsVehicleTypesTab />}

      {/* Tab 4: Schema Health & Daily Cron */}
      {activeTab === 'health' && (
        <div className="space-y-5">
          <section className="rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200/80 dark:border-[#244737] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-extrabold text-base text-slate-800 dark:text-white">
                  สุขภาพฐานข้อมูล Schema <code>vehicleapp</code>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  ตรวจสอบการเชื่อมต่อ Multi-Schema บน Supabase โปรเจกต์เดียวกับ Portal SSO-VR
                  {health?.checked_at && (
                    <span className="ml-1.5 font-mono">
                      (ตรวจล่าสุด: {formatThaiDateTime(health.checked_at, { showSeconds: true })})
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-bold border ${
                    healthIsError
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : health?.healthy
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-300'
                  }`}
                >
                  {healthIsError
                    ? 'ตรวจสอบไม่สำเร็จ'
                    : health?.healthy
                      ? 'Schema Healthy'
                      : 'กำลังตรวจสอบ...'}
                </span>
                <button
                  type="button"
                  disabled={healthFetching}
                  onClick={() => void handleRefetchHealth()}
                  className="bma-btn-outline text-xs py-1.5"
                >
                  <i className={`fa-solid ${healthFetching ? 'fa-spinner fa-spin' : 'fa-rotate'}`} />
                  <span>ตรวจสอบอีกครั้ง</span>
                </button>
              </div>
            </div>

            {healthIsError && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
                <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                {healthError instanceof Error ? healthError.message : 'ไม่สามารถเรียก fn_schema_health ได้'}
              </div>
            )}

            {health && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#183025]">
                  <p className="text-slate-500">Vehicle Types</p>
                  <p className="text-lg font-extrabold mt-0.5">{health.vehicle_types_count}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#183025]">
                  <p className="text-slate-500">Vehicles</p>
                  <p className="text-lg font-extrabold mt-0.5">{health.vehicles_count}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#183025]">
                  <p className="text-slate-500">Activities</p>
                  <p className="text-lg font-extrabold mt-0.5">{health.activities_count}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#183025]">
                  <p className="text-slate-500">Settings</p>
                  <p className="text-lg font-extrabold mt-0.5">{health.settings_count}</p>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200/80 dark:border-[#244737] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-extrabold text-base text-slate-800 dark:text-white flex items-center gap-2">
                  <i className="fa-solid fa-clock text-[#00744B] dark:text-emerald-400" />
                  งานตั้งเวลารีเฟรชสถานะรายวันอัตโนมัติ (<code>pg_cron</code>)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  เทียบเท่า Trigger เที่ยงคืนของ Ex Project — เรียก <code>vehicleapp.fn_refresh_vehicle_statuses()</code> ทุกวัน 00:00 น. เวลาไทย (<code>0 17 * * *</code> UTC)
                </p>
              </div>
              <button
                type="button"
                disabled={cronFetching}
                onClick={() => void handleRefetchCron()}
                className="bma-btn-outline text-xs py-1.5"
              >
                <i className={`fa-solid ${cronFetching ? 'fa-spinner fa-spin' : 'fa-rotate'}`} />
                <span>{cronFetching ? 'กำลังตรวจสอบ...' : 'ตรวจสอบสถานะ'}</span>
              </button>
            </div>

            {cronIsError ? (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200">
                <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                ไม่สามารถตรวจสอบสถานะ pg_cron ได้:{' '}
                {cronError instanceof Error ? cronError.message : 'กรุณาตรวจสอบว่าได้รัน Migration 004 แล้ว'}
              </div>
            ) : cronStatus ? (
              <div className="rounded-xl bg-slate-50 dark:bg-[#163024] border border-slate-200/80 dark:border-[#244737] p-4 text-xs space-y-1.5">
                <p>
                  <strong>Extension <code>pg_cron</code>:</strong>{' '}
                  {cronStatus.installed ? (
                    <span className="text-emerald-700 dark:text-emerald-300 font-bold">ติดตั้งแล้ว</span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-300 font-bold">
                      ยังไม่ได้เปิดใช้งาน (สามารถเปิดได้ที่ Supabase Dashboard → Database → Extensions → pg_cron แล้วรัน Migration 004 ซ้ำ)
                    </span>
                  )}
                </p>
                <p>
                  <strong>Job:</strong> <code>{cronStatus.jobname}</code> ·{' '}
                  <strong>Schedule:</strong> <code>{cronStatus.schedule || '-'}</code> ·{' '}
                  <strong>สถานะ:</strong>{' '}
                  {cronStatus.active ? (
                    <span className="text-emerald-700 dark:text-emerald-300 font-bold">Active</span>
                  ) : (
                    <span className="text-slate-500 font-bold">
                      Inactive (วิว <code>v_vehicles_enriched</code> คำนวณสถานะสดทุก Query อยู่แล้ว)
                    </span>
                  )}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                <i className="fa-solid fa-spinner fa-spin mr-1.5" />
                กำลังโหลดสถานะ pg_cron...
              </p>
            )}
          </section>
        </div>
      )}

      {/* Tab 5: Audit Logs */}
      {activeTab === 'audit' && (
        <section className="rounded-2xl bg-white dark:bg-[#11231B] border border-slate-200/80 dark:border-[#244737] overflow-hidden shadow-xs">
          <div className="p-4 border-b border-slate-200/80 dark:border-[#244737] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 flex-1">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="ค้นหาผู้ดำเนินการ, action, entity..."
                    className="bma-input pl-9 text-xs"
                  />
                </div>

                <select
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  className="bma-input w-auto text-xs"
                >
                  <option value="all">ทุก Action</option>
                  {auditActions.map((act) => (
                    <option key={act} value={act}>
                      {act}
                    </option>
                  ))}
                </select>

                {(auditSearch || auditActionFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuditSearch('');
                      setAuditActionFilter('all');
                    }}
                    className="text-xs font-bold text-[#00744B] dark:text-emerald-400 hover:underline"
                  >
                    ล้างตัวกรอง
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  แสดง <strong>{filteredAuditLogs.length}</strong> จาก {auditLogs.length} รายการ
                </span>
                <button
                  type="button"
                  disabled={auditFetching}
                  onClick={() => void handleRefetchAudit()}
                  className="bma-btn-outline text-xs py-1.5"
                >
                  <i className={`fa-solid ${auditFetching ? 'fa-spinner fa-spin' : 'fa-rotate'}`} />
                  <span>{auditFetching ? 'กำลังโหลด...' : 'รีเฟรช'}</span>
                </button>
              </div>
            </div>

            {auditIsError && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-2">
                <span>
                  <i className="fa-solid fa-triangle-exclamation mr-1.5" />
                  โหลด Audit Logs ไม่สำเร็จ:{' '}
                  {auditError instanceof Error ? auditError.message : 'กรุณาลองใหม่อีกครั้ง'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleRefetchAudit()}
                  className="bma-btn-outline text-xs py-1"
                >
                  ลองใหม่
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            {loadingAudit ? (
              <div className="py-12 text-center text-sm text-slate-400">
                <i className="fa-solid fa-spinner fa-spin mr-2" />
                กำลังโหลด Audit Logs...
              </div>
            ) : filteredAuditLogs.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                ไม่พบประวัติการใช้งานใน <code>vehicleapp.audit_logs</code>
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-[#163024] font-bold text-slate-600 dark:text-emerald-200">
                  <tr>
                    <th className="px-4 py-3">วันเวลา (พ.ศ.)</th>
                    <th className="px-4 py-3">ผู้ดำเนินการ</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">ตาราง / รหัส</th>
                    <th className="px-4 py-3">รายละเอียด Payload</th>
                    <th className="px-4 py-3 text-right">ดู</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#244737]">
                  {filteredAuditLogs.map((log) => {
                    const payloadStr = JSON.stringify(log.payload || {});
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-white/5">
                        <td className="px-4 py-2.5 font-mono whitespace-nowrap text-slate-500">
                          {formatThaiDateTime(log.created_at, { showSeconds: true })}
                        </td>
                        <td className="px-4 py-2.5 font-bold text-slate-800 dark:text-white">
                          {log.actor_name || '-'}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-emerald-500/12 text-[#00744B] dark:text-emerald-300">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {log.entity_type}
                          {log.entity_id ? ` (${log.entity_id.slice(0, 16)})` : ''}
                        </td>
                        <td
                          title={payloadStr}
                          className="px-4 py-2.5 font-mono text-[11px] text-slate-500 max-w-sm truncate"
                        >
                          {payloadStr}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspectingLog(log)}
                            title="ดูข้อมูล Payload เต็ม"
                            className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#244737] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 inline-flex items-center justify-center"
                          >
                            <i className="fa-regular fa-eye text-[11px]" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* Audit Log Payload JSON Modal */}
      <ResponsiveModal
        open={Boolean(inspectingLog)}
        onClose={() => setInspectingLog(null)}
        title={inspectingLog ? `รายละเอียด Audit Log: ${inspectingLog.action}` : 'รายละเอียด Audit Log'}
        subtitle={
          inspectingLog
            ? `${inspectingLog.actor_name || '-'} · ${formatThaiDateTime(inspectingLog.created_at, { showSeconds: true })}`
            : undefined
        }
        icon="fa-shield-halved"
        size="md"
        footer={
          <button type="button" onClick={() => setInspectingLog(null)} className="bma-btn-primary">
            ปิดหน้าต่าง
          </button>
        }
      >
        {inspectingLog && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#163024]">
                <p className="text-[11px] text-slate-500">ตาราง (Entity Type)</p>
                <p className="font-mono font-bold mt-0.5">{inspectingLog.entity_type}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#163024]">
                <p className="text-[11px] text-slate-500">รหัสอ้างอิง (Entity ID)</p>
                <p className="font-mono font-bold mt-0.5 break-all">{inspectingLog.entity_id || '-'}</p>
              </div>
            </div>
            <div>
              <p className="bma-label">Payload JSON</p>
              <pre className="p-3 rounded-xl bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto max-h-72">
                {JSON.stringify(inspectingLog.payload || {}, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </ResponsiveModal>
    </div>
  );
}
