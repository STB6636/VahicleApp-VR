import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import { getDriveDownloadUrl } from '@/components/vehicles/VehiclePhotoLightbox';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import { formatConsolidatedOrg } from '@/lib/vehicleFormUtils';
import { ACTIVITY_TYPE_MAP } from '@/lib/vehicleStatus';
import type {
  ActivityTypeCode,
  RepairLineItem,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';

export interface ActivityDetailModalProps {
  activity: VehicleActivityRow | null;
  vehicle?: VehicleEnrichedRow | null;
  onClose: () => void;
  canEdit?: boolean;
  onEdit?: (activity: VehicleActivityRow) => void;
}

const ACTIVITY_TYPE_STYLE: Record<
  ActivityTypeCode,
  { hex: string; iconBg: string; badgeCls: string }
> = {
  TAX_RENEWAL: {
    hex: '#059669',
    iconBg: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    badgeCls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  MAINTENANCE_SEND: {
    hex: '#D97706',
    iconBg: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    badgeCls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  },
  MAINTENANCE_COMPLETE: {
    hex: '#0284C7',
    iconBg: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    badgeCls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  },
  DECOMMISSION: {
    hex: '#64748B',
    iconBg: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    badgeCls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  },
  DISPOSE: {
    hex: '#E11D48',
    iconBg: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    badgeCls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  RESTORE_NORMAL: {
    hex: '#7C3AED',
    iconBg: 'bg-violet-500/15 text-[#6D28D9] dark:text-violet-300 border-violet-500/30',
    badgeCls: 'bg-violet-500/15 text-[#6D28D9] dark:text-violet-300 border-violet-500/30',
  },
};

function resolveVehicleIdentity(
  vehicle: VehicleEnrichedRow | null | undefined,
  fallbackId: string
): string {
  if (!vehicle) return fallbackId;
  const isVessel = vehicle.asset_category === 'VESSEL' || vehicle.is_vessel;
  const isOther = vehicle.asset_category === 'OTHER';

  if (isVessel) {
    return vehicle.vessel_name?.trim() || vehicle.vehicle_label?.trim() || vehicle.vehicle_code;
  }
  if (isOther) {
    return vehicle.asset_name?.trim() || vehicle.vehicle_label?.trim() || vehicle.vehicle_code;
  }
  const plateWithProvince = [vehicle.license_plate?.trim(), vehicle.province?.trim()]
    .filter(Boolean)
    .join(' ');
  return plateWithProvince || vehicle.vehicle_label?.trim() || vehicle.vehicle_code;
}

function formatBaht(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return '-';
  return `${Number(value).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} บาท`;
}

export function ActivityDetailModal({
  activity,
  vehicle,
  onClose,
  canEdit = false,
  onEdit,
}: ActivityDetailModalProps) {
  if (!activity) return null;

  const typeMeta = ACTIVITY_TYPE_MAP[activity.activity_type];
  const typeStyle = ACTIVITY_TYPE_STYLE[activity.activity_type] ?? ACTIVITY_TYPE_STYLE.RESTORE_NORMAL;
  const typeIcon = typeMeta?.icon || 'fa-file-lines';
  const typeLabel = activity.activity_label_th || typeMeta?.labelTh || activity.activity_type;

  const vehicleIdentity = resolveVehicleIdentity(vehicle, activity.vehicle_id);
  const consolidatedOrg = formatConsolidatedOrg(vehicle);

  const repairItems: RepairLineItem[] = Array.isArray(activity.repair_items)
    ? activity.repair_items
    : [];
  const hasMaintenanceData =
    activity.odometer_km != null ||
    activity.repair_cost != null ||
    repairItems.length > 0;

  const repairItemsSum = repairItems.reduce((acc, item) => {
    const val = Number(item.amount);
    return Number.isFinite(val) ? acc + val : acc;
  }, 0);
  const parsedRepairCost =
    activity.repair_cost != null ? Number(activity.repair_cost) : Number.NaN;
  const displayRepairTotal = Number.isFinite(parsedRepairCost)
    ? parsedRepairCost
    : repairItems.length > 0
      ? repairItemsSum
      : null;

  const fileUrl = activity.file_url?.trim() || '';
  const fileName = activity.file_name?.trim() || 'เอกสารหลักฐานแนบ';
  const isPdfFile = /\.pdf(\?|$)/i.test(fileName) || /\.pdf(\?|$)/i.test(fileUrl);
  const downloadUrl = fileUrl ? getDriveDownloadUrl(fileUrl) : '';

  return (
    <ResponsiveModal
      open={Boolean(activity)}
      onClose={onClose}
      title={`รายละเอียดกิจกรรม (${activity.activity_code})`}
      subtitle={typeLabel}
      icon={typeIcon}
      size="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="bma-btn-outline">
            ปิดหน้าต่าง
          </button>
          {canEdit && onEdit && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(activity);
              }}
              className="bma-btn-primary"
            >
              <i className="fa-solid fa-pen-to-square" />
              <span>แก้ไขประวัติ</span>
            </button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Resume Header Band */}
        <div
          className="rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-4 space-y-3"
          style={{ borderLeft: `4px solid ${typeStyle.hex}` }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 text-base ${typeStyle.iconBg}`}
              >
                <i className={`fa-solid ${typeIcon}`} />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${typeStyle.badgeCls}`}
                  >
                    {typeLabel}
                  </span>
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] text-slate-600 dark:text-slate-300 font-bold">
                    {activity.activity_code}
                  </span>
                </div>

                <div className="flex flex-wrap items-baseline gap-2 pt-0.5">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-800 dark:text-white leading-snug">
                    {vehicleIdentity}
                  </h3>
                  {vehicle?.vehicle_type_name && (
                    <span className="text-[11px] font-semibold text-[#6D28D9] dark:text-violet-300">
                      ({vehicle.vehicle_type_name})
                    </span>
                  )}
                  {vehicle?.vehicle_code && (
                    <span className="font-mono text-[10px] text-slate-400">
                      #{vehicle.vehicle_code}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <i className="fa-solid fa-sitemap text-[#6D28D9] dark:text-violet-300 text-[10px] shrink-0" />
                  <span className="truncate">{consolidatedOrg}</span>
                </p>
              </div>
            </div>

            {/* Status Transition */}
            {(activity.previous_status || activity.new_status) && (
              <div className="flex flex-col items-start sm:items-end gap-1 shrink-0">
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  การเปลี่ยนสถานะ
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {activity.previous_status && (
                    <VehicleStatusBadge status={activity.previous_status} />
                  )}
                  {activity.previous_status && activity.new_status && (
                    <i className="fa-solid fa-arrow-right text-slate-400 text-[10px]" />
                  )}
                  {activity.new_status && <VehicleStatusBadge status={activity.new_status} />}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Section 1: ข้อมูลเอกสารและกำหนดการ */}
        <ResumeSection title="ข้อมูลเอกสารและกำหนดการ" icon="fa-calendar-check">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
            <ResumeRow label="เลขที่เอกสารอ้างอิง" value={activity.document_no} mono />
            <ResumeRow
              label="วันที่ดำเนินการ"
              value={formatThaiDate(activity.start_date, 'long')}
            />
            <ResumeRow
              label="วันสิ้นอายุใหม่"
              value={formatThaiDate(activity.expiry_date, 'long')}
              highlight={Boolean(activity.expiry_date)}
            />
            <ResumeRow label="สถานที่ / อู่ซ่อม" value={activity.location} />
          </div>
        </ResumeSection>

        {/* Section 2: ข้อมูลการซ่อมบำรุง (conditional) */}
        {hasMaintenanceData && (
          <ResumeSection title="ข้อมูลการซ่อมบำรุง" icon="fa-screwdriver-wrench">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
              <ResumeRow
                label="เลขระยะทางเมื่อเข้าซ่อม"
                value={
                  activity.odometer_km != null
                    ? `${Number(activity.odometer_km).toLocaleString('th-TH')} กม.`
                    : null
                }
                mono
              />
              <ResumeRow
                label="ยอดค่าซ่อมรวม"
                value={displayRepairTotal != null ? formatBaht(displayRepairTotal) : null}
                highlight={displayRepairTotal != null}
                mono
              />
            </div>

            {repairItems.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-200 border-b border-[#E4DCF5] dark:border-[#3B2D66]">
                    <tr>
                      <th className="px-3 py-2 w-12 text-center font-bold">ลำดับ</th>
                      <th className="px-3 py-2 font-bold">รายการซ่อม</th>
                      <th className="px-3 py-2 text-right font-bold w-32">ราคา (บาท)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-violet-100/70 dark:divide-[#3B2D66] bg-white dark:bg-[#1B1430]">
                    {repairItems.map((item, idx) => (
                      <tr key={`${item.description}-${idx}`}>
                        <td className="px-3 py-2 text-center font-mono text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-200 font-medium">
                          {item.description || '-'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-800 dark:text-white whitespace-nowrap">
                          {(Number.isFinite(Number(item.amount)) ? Number(item.amount) : 0).toLocaleString(
                            'th-TH',
                            {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            }
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#FAF8FF] dark:bg-[#251C42]/70 border-t border-[#E4DCF5] dark:border-[#3B2D66]">
                    <tr>
                      <td
                        colSpan={2}
                        className="px-3 py-2 text-right font-extrabold text-slate-600 dark:text-slate-300"
                      >
                        รวมทั้งสิ้น ({repairItems.length} รายการ)
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-extrabold text-[#6D28D9] dark:text-violet-300 whitespace-nowrap">
                        {(displayRepairTotal ?? repairItemsSum).toLocaleString('th-TH', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </ResumeSection>
        )}

        {/* Section 3: รายละเอียด หมายเหตุ และเอกสารแนบ */}
        <ResumeSection title="รายละเอียด หมายเหตุ และเอกสารแนบ" icon="fa-file-lines">
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                รายละเอียดการดำเนินการ
              </p>
              {activity.details?.trim() ? (
                <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed rounded-xl bg-[#FAF8FF] dark:bg-[#251C42]/60 border border-[#E4DCF5]/70 dark:border-[#3B2D66] px-3 py-2.5">
                  {activity.details}
                </p>
              ) : (
                <p className="text-xs text-slate-400">-</p>
              )}
            </div>

            {activity.remarks?.trim() && (
              <div>
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                  หมายเหตุเพิ่มเติม
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/40 px-3 py-2.5">
                  {activity.remarks}
                </p>
              </div>
            )}

            <div>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">
                เอกสารแนบ / หลักฐาน
              </p>
              {fileUrl ? (
                <div className="rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-lg bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center shrink-0">
                      <i
                        className={`fa-solid ${isPdfFile ? 'fa-file-pdf' : 'fa-paperclip'} text-sm`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-800 dark:text-white truncate">
                        {fileName}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        คลิกเปิดดูหรือดาวน์โหลดไฟล์หลักฐาน
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition inline-flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-up-right-from-square text-[11px]" />
                      <span>เปิดดู</span>
                    </a>
                    <a
                      href={downloadUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download
                      className="px-3 py-1.5 rounded-lg border border-[#D8C7F7] dark:border-[#4C3985] bg-white dark:bg-[#1B1430] hover:bg-[#F3EEFF] dark:hover:bg-violet-950/50 text-[#6D28D9] dark:text-violet-200 text-xs font-bold transition inline-flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-download text-[11px]" />
                      <span>ดาวน์โหลด</span>
                    </a>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">ไม่มีเอกสารแนบ</p>
              )}
            </div>
          </div>
        </ResumeSection>

        {/* Section 4: ข้อมูลผู้บันทึก / แก้ไข */}
        <ResumeSection title="ข้อมูลผู้บันทึก / แก้ไข" icon="fa-user-clock">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
            <ResumeRow label="ผู้บันทึกข้อมูล" value={activity.recorded_by_name} />
            <ResumeRow
              label="วันเวลาที่บันทึก"
              value={formatThaiDateTime(activity.recorded_at)}
              mono
            />
            {activity.updated_by_name?.trim() && (
              <>
                <ResumeRow label="แก้ไขล่าสุดโดย" value={activity.updated_by_name} />
                <ResumeRow
                  label="วันเวลาที่แก้ไขล่าสุด"
                  value={formatThaiDateTime(activity.updated_at)}
                  mono
                />
              </>
            )}
          </div>
        </ResumeSection>
      </div>
    </ResponsiveModal>
  );
}

function ResumeSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] p-4">
      <div className="flex items-center gap-2 pb-2 mb-2.5 border-b border-[#E4DCF5] dark:border-[#3B2D66]">
        <span className="w-6 h-6 rounded-lg bg-[#F3EEFF] dark:bg-[#251C42] text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-[11px] shrink-0">
          <i className={`fa-solid ${icon}`} />
        </span>
        <h4 className="text-xs font-extrabold text-slate-800 dark:text-white tracking-tight">
          {title}
        </h4>
      </div>
      {children}
    </section>
  );
}

function ResumeRow({
  label,
  value,
  mono = false,
  highlight = false,
}: {
  label: string;
  value?: string | null;
  mono?: boolean;
  highlight?: boolean;
}) {
  const display = value && value.trim() ? value : '-';
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 border-b border-violet-100/80 dark:border-[#3B2D66]/80 last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0">
      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">{label}</span>
      <span
        className={`text-xs font-bold text-right break-words ${
          mono ? 'font-mono' : ''
        } ${
          highlight
            ? 'text-[#6D28D9] dark:text-violet-300'
            : display === '-'
              ? 'text-slate-400 font-normal'
              : 'text-slate-800 dark:text-white'
        }`}
      >
        {display}
      </span>
    </div>
  );
}
