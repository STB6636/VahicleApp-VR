import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { vehicleService } from '@/services/vehicleService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { VEHICLE_STATUS_MAP } from '@/lib/vehicleStatus';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import { VehicleDetailModal } from '@/components/vehicles/VehicleDetailModal';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import { useAuthStore, isVehicleAdminOrAbove } from '@/stores/useAuthStore';
import type { VehicleEnrichedRow, VehicleStatusCode } from '@/types/vehicle.types';

const STATUS_CARDS: Array<{
  key: VehicleStatusCode | 'TOTAL';
  label: string;
  icon: string;
  gradient: string;
}> = [
  { key: 'TOTAL', label: 'ทั้งหมด', icon: 'fa-layer-group', gradient: 'linear-gradient(135deg, #4C1D95 0%, #7C3AED 100%)' },
  { key: 'NORMAL', label: 'ปกติ', icon: 'fa-circle-check', gradient: 'linear-gradient(135deg, #065F46 0%, #10B981 100%)' },
  { key: 'WARNING', label: 'กำลังจะหมดอายุ', icon: 'fa-clock', gradient: 'linear-gradient(135deg, #B45309 0%, #F59E0B 100%)' },
  { key: 'MAINTENANCE_WARNING', label: 'ซ่อมฯ/กำลังหมดอายุ', icon: 'fa-screwdriver-wrench', gradient: 'linear-gradient(135deg, #9A3412 0%, #EA580C 100%)' },
  { key: 'EXPIRED', label: 'สิ้นอายุแล้ว', icon: 'fa-circle-exclamation', gradient: 'linear-gradient(135deg, #9F1239 0%, #E11D48 100%)' },
  { key: 'MAINTENANCE_EXPIRED', label: 'ซ่อมฯ/สิ้นอายุแล้ว', icon: 'fa-wrench', gradient: 'linear-gradient(135deg, #9D174D 0%, #DB2777 100%)' },
  { key: 'MAINTENANCE', label: 'ซ่อมบำรุง', icon: 'fa-tools', gradient: 'linear-gradient(135deg, #075985 0%, #0284C7 100%)' },
  { key: 'DECOMMISSIONED', label: 'ยุบสภาพรอจำหน่าย', icon: 'fa-box-archive', gradient: 'linear-gradient(135deg, #57534E 0%, #78716C 100%)' },
  { key: 'DISPOSED', label: 'จำหน่าย', icon: 'fa-ban', gradient: 'linear-gradient(135deg, #334155 0%, #64748B 100%)' },
];

type UrgentStatusCode =
  | 'EXPIRED'
  | 'MAINTENANCE_EXPIRED'
  | 'WARNING'
  | 'MAINTENANCE_WARNING'
  | 'MAINTENANCE';

const URGENT_GROUP_ORDER: UrgentStatusCode[] = [
  'EXPIRED',
  'MAINTENANCE_EXPIRED',
  'WARNING',
  'MAINTENANCE_WARNING',
  'MAINTENANCE',
];

const URGENT_GROUP_THEME: Record<
  UrgentStatusCode,
  { bar: string; countText: string; link: string; thead: string }
> = {
  EXPIRED: {
    bar: 'bg-rose-50/90 dark:bg-rose-950/45 border-b border-rose-200/70 dark:border-rose-800/40',
    countText: 'text-rose-800 dark:text-rose-200',
    link: 'text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-200',
    thead: 'bg-rose-50/45 dark:bg-rose-950/25 text-rose-900/80 dark:text-rose-200/85 border-b border-rose-200/60 dark:border-rose-800/40',
  },
  MAINTENANCE_EXPIRED: {
    bar: 'bg-pink-50/90 dark:bg-pink-950/45 border-b border-pink-200/70 dark:border-pink-800/40',
    countText: 'text-pink-800 dark:text-pink-200',
    link: 'text-pink-700 dark:text-pink-300 hover:text-pink-900 dark:hover:text-pink-200',
    thead: 'bg-pink-50/45 dark:bg-pink-950/25 text-pink-900/80 dark:text-pink-200/85 border-b border-pink-200/60 dark:border-pink-800/40',
  },
  WARNING: {
    bar: 'bg-amber-50/90 dark:bg-amber-950/45 border-b border-amber-200/70 dark:border-amber-800/40',
    countText: 'text-amber-900 dark:text-amber-200',
    link: 'text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-200',
    thead: 'bg-amber-50/45 dark:bg-amber-950/25 text-amber-900/80 dark:text-amber-200/85 border-b border-amber-200/60 dark:border-amber-800/40',
  },
  MAINTENANCE_WARNING: {
    bar: 'bg-orange-50/90 dark:bg-orange-950/45 border-b border-orange-200/70 dark:border-orange-800/40',
    countText: 'text-orange-900 dark:text-orange-200',
    link: 'text-orange-800 dark:text-orange-300 hover:text-orange-950 dark:hover:text-orange-200',
    thead: 'bg-orange-50/45 dark:bg-orange-950/25 text-orange-900/80 dark:text-orange-200/85 border-b border-orange-200/60 dark:border-orange-800/40',
  },
  MAINTENANCE: {
    bar: 'bg-sky-50/90 dark:bg-sky-950/45 border-b border-sky-200/70 dark:border-sky-800/40',
    countText: 'text-sky-900 dark:text-sky-200',
    link: 'text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200',
    thead: 'bg-sky-50/45 dark:bg-sky-950/25 text-sky-900/80 dark:text-sky-200/85 border-b border-sky-200/60 dark:border-sky-800/40',
  },
};

export function DashboardPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
  const canManage = isVehicleAdminOrAbove(user, appPermission);

  const { settings } = useAppSettings(true);
  const [detailVehicle, setDetailVehicle] = useState<VehicleEnrichedRow | null>(null);

  const { data: vehicles = [], isLoading, error } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
  });

  const { data: recentActivities = [] } = useQuery({
    queryKey: QUERY_KEYS.activities(undefined, 50),
    queryFn: () => vehicleService.listRecentActivities(50),
  });

  const vehicleMap = useMemo(() => {
    const map = new Map<string, VehicleEnrichedRow>();
    for (const v of vehicles) map.set(v.id, v);
    return map;
  }, [vehicles]);

  const counts = useMemo(
    () =>
      vehicles.reduce<Record<string, number>>((acc, v) => {
        const st = v.computed_status_code || v.status_code;
        acc[st] = (acc[st] || 0) + 1;
        return acc;
      }, {}),
    [vehicles]
  );

  // Urgent tracking queue grouped by the 5 urgent statuses (mirrors Ex Project view-dashboard)
  const groupedTracking = useMemo(() => {
    const urgent = vehicles
      .filter((v) => VEHICLE_STATUS_MAP[v.computed_status_code || v.status_code]?.needsTracking)
      .sort((a, b) => {
        const pa = VEHICLE_STATUS_MAP[a.computed_status_code || a.status_code]?.priority ?? 99;
        const pb = VEHICLE_STATUS_MAP[b.computed_status_code || b.status_code]?.priority ?? 99;
        if (pa !== pb) return pa - pb;
        return String(a.current_expiry_date || '').localeCompare(String(b.current_expiry_date || ''));
      })
      .slice(0, settings.dashboardTrackingLimit);

    const groups: Array<{ statusCode: UrgentStatusCode; labelTh: string; rows: VehicleEnrichedRow[] }> = [];
    for (const code of URGENT_GROUP_ORDER) {
      const rows = urgent.filter((v) => (v.computed_status_code || v.status_code) === code);
      if (rows.length > 0) {
        groups.push({
          statusCode: code,
          labelTh: VEHICLE_STATUS_MAP[code].labelTh,
          rows,
        });
      }
    }
    return { total: urgent.length, groups };
  }, [vehicles, settings.dashboardTrackingLimit]);

  const latestActivities = useMemo(
    () => recentActivities.slice(0, settings.dashboardRecentLimit),
    [recentActivities, settings.dashboardRecentLimit]
  );

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 p-4 text-sm text-amber-800 dark:text-amber-200 flex items-start gap-3">
          <i className="fa-solid fa-triangle-exclamation mt-0.5" />
          <div>
            <p className="font-bold">ไม่สามารถโหลดข้อมูลจาก Schema <code>vehicleapp</code> ได้</p>
            <p className="text-xs mt-1 opacity-90">{error.message}</p>
          </div>
        </div>
      )}

      {/* 9 Status KPI Cards — Portal SSO Solid-Gradient .stat-card (clickable -> filter VehiclesPage) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3.5">
        {STATUS_CARDS.map((card) => {
          const val = card.key === 'TOTAL' ? vehicles.length : counts[card.key] || 0;
          return (
            <button
              key={card.key}
              type="button"
              title={card.label}
              onClick={() =>
                navigate(card.key === 'TOTAL' ? '/vehicles' : `/vehicles?status=${card.key}`)
              }
              className="stat-card text-left"
              style={{ background: card.gradient }}
            >
              <div className="deco-1" aria-hidden="true" />
              <div className="deco-2" aria-hidden="true" />
              <div className="stat-content flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white/95 truncate">
                    {card.label}
                  </p>
                  <p className="text-2xl sm:text-3xl font-black text-white mt-1 leading-none">
                    {isLoading ? '—' : val}
                  </p>
                </div>
                <div className="stat-icon-box">
                  <i className={`fa-solid ${card.icon}`} />
                </div>
              </div>
            </button>
          );
        })}
      </section>

      {/* Main Content Split: 5-Status Grouped Tracking Queue + Latest Activities */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 rounded-2xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] shadow-xs overflow-hidden">
          <div className="px-5 py-4 bg-gradient-to-r from-rose-50 via-orange-50/90 to-amber-50/80 dark:from-rose-950/60 dark:via-orange-950/45 dark:to-amber-950/40 border-b border-rose-200/80 dark:border-rose-800/50 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-rose-100 dark:bg-rose-900/60 border border-rose-200/80 dark:border-rose-700/60 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-bell" />
              </div>
              <div className="min-w-0">
                <h2 className="font-extrabold text-base text-rose-950 dark:text-rose-100">
                  รายการที่ต้องติดตามเร่งด่วน
                </h2>
                <p className="text-xs text-rose-800/80 dark:text-rose-200/80">
                  จัดกลุ่มตาม 5 สถานะเร่งด่วน (แจ้งเตือนล่วงหน้า {settings.warningDaysBefore} วัน · แสดงสูงสุด{' '}
                  {settings.dashboardTrackingLimit} รายการ)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/activities', { state: { openRecordModal: true } })}
              className="bma-btn-primary text-xs"
            >
              <i className="fa-solid fa-plus" />
              <span>บันทึกต่ออายุ / กิจกรรม</span>
            </button>
          </div>

          {groupedTracking.total === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              <i className="fa-solid fa-circle-check text-2xl text-emerald-500/60 mb-2 block" />
              ยังไม่มีรายการยานพาหนะที่ต้องติดตามในขณะนี้
            </div>
          ) : (
            <div className="divide-y divide-[#E4DCF5] dark:divide-[#3B2D66]">
              {groupedTracking.groups.map((grp) => {
                const theme = URGENT_GROUP_THEME[grp.statusCode];
                return (
                  <div key={grp.statusCode}>
                    <div className={`px-5 py-2.5 flex items-center justify-between gap-2 ${theme.bar}`}>
                      <div className="flex items-center gap-2">
                        <VehicleStatusBadge status={grp.statusCode} />
                        <span className={`text-xs font-bold ${theme.countText}`}>
                          {grp.rows.length} รายการ
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/vehicles?status=${grp.statusCode}`)}
                        className={`text-[11px] font-bold hover:underline ${theme.link}`}
                      >
                        ดูทั้งหมดในกลุ่มนี้
                      </button>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="table-fixed w-full min-w-[760px] text-sm text-left">
                        <colgroup>
                          <col className="w-[24%]" />
                          <col className="w-[24%]" />
                          <col className="w-[21%]" />
                          <col className="w-[16%]" />
                          <col className="w-[15%]" />
                        </colgroup>
                        <thead className={`text-[11px] font-bold ${theme.thead}`}>
                          <tr>
                            <th className="px-4 py-2">ประเภท / ทะเบียน</th>
                            <th className="px-4 py-2">ผู้ดูแล / ตำแหน่ง+ระดับ</th>
                            <th className="px-4 py-2">ส่วนราชการ</th>
                            <th className="px-4 py-2">วันสิ้นอายุ</th>
                            <th className="px-4 py-2 text-right">ดำเนินการ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-violet-100/70 dark:divide-[#3B2D66]">
                          {grp.rows.map((v) => {
                            const posLevel = formatVehicleCaretakerPositionLevel(v);
                            return (
                              <tr key={v.id} className="hover:bg-[#FAF8FF] dark:hover:bg-white/5">
                                <td className="px-4 py-3 align-top break-words">
                                  <button
                                    type="button"
                                    onClick={() => setDetailVehicle(v)}
                                    className="max-w-full text-left group break-words"
                                  >
                                    <p className="font-bold text-slate-800 dark:text-white group-hover:text-[#6D28D9] dark:group-hover:text-violet-300 break-words">
                                      {v.vehicle_label}
                                    </p>
                                    <p className="text-xs text-slate-500 break-words">{v.vehicle_type_name}</p>
                                  </button>
                                </td>
                                <td className="px-4 py-3 align-top break-words">
                                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 break-words">
                                    {v.caretaker_name || '-'}
                                  </p>
                                  {posLevel && (
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                                      {posLevel}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 align-top text-xs text-slate-600 dark:text-slate-300 break-words">
                                  {v.department_name || v.office_name || '-'}
                                </td>
                                <td className="px-4 py-3 align-top font-mono text-xs whitespace-nowrap">
                                  {formatThaiDate(v.current_expiry_date)}
                                </td>
                                <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate('/activities', { state: { preselectedVehicleId: v.id } })
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-violet-500/12 hover:bg-violet-500/20 text-[#6D28D9] dark:text-violet-300 text-xs font-bold transition"
                                  >
                                    <i className="fa-solid fa-clipboard-check mr-1" />
                                    บันทึก
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Latest Activities */}
        <section className="rounded-2xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] shadow-xs overflow-hidden flex flex-col">
          <div className="px-5 py-4 bg-gradient-to-r from-sky-50 via-cyan-50/90 to-indigo-50/80 dark:from-sky-950/60 dark:via-cyan-950/45 dark:to-indigo-950/40 border-b border-sky-200/80 dark:border-sky-800/50 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-900/60 border border-sky-200/80 dark:border-sky-700/60 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-clock-rotate-left" />
              </div>
              <div className="min-w-0">
                <h2 className="font-extrabold text-base text-sky-950 dark:text-sky-100">
                  กิจกรรมล่าสุด
                </h2>
                <p className="text-xs text-sky-800/80 dark:text-sky-200/80">
                  รายการบันทึกล่าสุด {settings.dashboardRecentLimit} รายการ
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/activities')}
              className="text-xs font-bold text-sky-700 dark:text-sky-300 hover:underline shrink-0"
            >
              ดูทั้งหมด
            </button>
          </div>

          <div className="divide-y divide-violet-100/70 dark:divide-[#3B2D66] flex-1">
            {latestActivities.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-slate-400">
                ยังไม่มีประวัติการทำรายการ
              </div>
            ) : (
              latestActivities.map((act) => {
                const v = vehicleMap.get(act.vehicle_id);
                return (
                  <div key={act.id} className="px-4 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-extrabold text-slate-800 dark:text-white truncate">
                        {act.activity_label_th}
                      </p>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {act.activity_code}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {v ? `[${v.vehicle_type_name}] ${v.vehicle_label}` : act.vehicle_id}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="truncate">{act.recorded_by_name}</span>
                      <span className="font-mono shrink-0">{formatThaiDateTime(act.recorded_at)}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      <VehicleDetailModal
        vehicle={detailVehicle}
        onClose={() => setDetailVehicle(null)}
        canManage={canManage}
        onRecordActivity={(v) =>
          navigate('/activities', { state: { preselectedVehicleId: v.id } })
        }
      />
    </div>
  );
}
