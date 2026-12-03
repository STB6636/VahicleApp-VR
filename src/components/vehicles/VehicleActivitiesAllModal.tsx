import { useEffect, useMemo, useRef, useState } from 'react';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import type {
  ActivityTypeCode,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';

export interface VehicleActivitiesAllModalProps {
  open: boolean;
  onClose: () => void;
  vehicle: VehicleEnrichedRow | null;
  activities: VehicleActivityRow[];
  onPrintReport: () => void;
  isPrinting?: boolean;
}

const PAGE_SIZE_OPTIONS = [5, 10, 15] as const;
type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number];

function buildVehicleSubtitle(vehicle: VehicleEnrichedRow | null): string | undefined {
  if (!vehicle) return undefined;
  const isVessel = vehicle.asset_category === 'VESSEL' || vehicle.is_vessel;
  const isOther = vehicle.asset_category === 'OTHER';

  if (isVessel) {
    return vehicle.vessel_name?.trim() || vehicle.vehicle_label?.trim() || undefined;
  }
  if (isOther) {
    const joined = [vehicle.vehicle_type_name?.trim(), vehicle.asset_name?.trim()]
      .filter(Boolean)
      .join(' ');
    return joined || vehicle.vehicle_label?.trim() || undefined;
  }
  const joined = [
    vehicle.vehicle_type_name?.trim(),
    vehicle.license_plate?.trim(),
    vehicle.province?.trim(),
  ]
    .filter(Boolean)
    .join(' ');
  return joined || vehicle.vehicle_label?.trim() || undefined;
}

function getActivityMeta(type: ActivityTypeCode): { icon: string; badgeClass: string } {
  switch (type) {
    case 'TAX_RENEWAL':
      return {
        icon: 'fa-file-circle-check',
        badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      };
    case 'MAINTENANCE_SEND':
      return {
        icon: 'fa-wrench',
        badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'MAINTENANCE_COMPLETE':
      return {
        icon: 'fa-circle-check',
        badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    case 'DECOMMISSION':
    case 'DISPOSE':
      return {
        icon: 'fa-ban',
        badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        icon: 'fa-rotate-left',
        badgeClass: 'bg-violet-500/15 text-[#6D28D9] dark:text-violet-300',
      };
  }
}

export function VehicleActivitiesAllModal({
  open,
  onClose,
  vehicle,
  activities,
  onPrintReport,
  isPrinting = false,
}: VehicleActivitiesAllModalProps) {
  const [pageSize, setPageSize] = useState<PageSizeOption>(5);
  const [page, setPage] = useState<number>(1);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Reset to page 1 whenever pageSize, open, or vehicle?.id changes
  useEffect(() => {
    setPage(1);
  }, [pageSize, open, vehicle?.id]);

  const totalCount = activities.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);

  // Keep page state clamped if activities list shrinks underneath
  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  // Scroll list back to top when page or pageSize changes
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [safePage, pageSize]);

  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return activities.slice(start, start + pageSize);
  }, [activities, safePage, pageSize]);

  const rangeStart = totalCount === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = totalCount === 0 ? 0 : Math.min(totalCount, safePage * pageSize);

  return (
    <ResponsiveModal
      open={open}
      onClose={onClose}
      title="ประวัติกิจกรรมทั้งหมด"
      subtitle={buildVehicleSubtitle(vehicle)}
      icon="fa-clock-rotate-left"
      size="lg"
      panelClassName="h-[88dvh] sm:h-[620px] sm:max-h-[88dvh]"
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      footer={
        <button type="button" onClick={onClose} className="bma-btn-outline">
          ปิดหน้าต่าง
        </button>
      }
    >
      {/* Top Pinned Bar */}
      <div className="shrink-0 px-5 py-3 bg-[#FAF8FF] dark:bg-[#251C42]/70 border-b border-[#E4DCF5] dark:border-[#3B2D66] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 dark:text-white">
          <i className="fa-solid fa-list-check text-[#6D28D9] dark:text-violet-300" />
          <span>ทั้งหมด {totalCount.toLocaleString('th-TH')} รายการ</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 text-xs">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-0.5">
              แสดงหน้าละ
            </span>
            <div
              role="group"
              aria-label="จำนวนรายการต่อหน้า"
              className="inline-flex rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] p-0.5"
            >
              {PAGE_SIZE_OPTIONS.map((size) => {
                const active = pageSize === size;
                return (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setPageSize(size)}
                    aria-pressed={active}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      active
                        ? 'bg-[#6D28D9] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-[#F3EEFF] dark:hover:bg-[#251C42]'
                    }`}
                  >
                    {size}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onPrintReport}
            disabled={totalCount === 0 || isPrinting}
            className="px-3 py-1.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid ${isPrinting ? 'fa-spinner fa-spin' : 'fa-print'}`} />
            <span>พิมพ์รายงานกิจกรรม</span>
          </button>
        </div>
      </div>

      {/* Scrollable Activities List */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3">
        {totalCount === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF]/60 dark:bg-[#251C42]/40 py-12 px-4 text-center space-y-2">
            <div className="w-11 h-11 mx-auto rounded-2xl bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-base">
              <i className="fa-solid fa-clock-rotate-left" />
            </div>
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              ยังไม่มีประวัติกิจกรรม
            </p>
          </div>
        ) : (
          pageItems.map((act, idx) => {
            const seqNo = rangeStart + idx;
            const meta = getActivityMeta(act.activity_type);
            const repairItems = Array.isArray(act.repair_items) ? act.repair_items : [];

            return (
              <article
                key={act.id}
                className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#251C42]/60 p-3.5 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-[#F3EEFF] dark:bg-violet-900/50 text-[#6D28D9] dark:text-violet-300 text-[10px] font-extrabold inline-flex items-center justify-center shrink-0">
                        {seqNo}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 ${meta.badgeClass}`}
                      >
                        <i className={`fa-solid ${meta.icon} text-[10px]`} />
                        <span>{act.activity_label_th}</span>
                      </span>
                      {act.previous_status && act.new_status && act.previous_status !== act.new_status ? (
                        <span className="inline-flex items-center gap-1">
                          <VehicleStatusBadge status={act.previous_status} />
                          <i className="fa-solid fa-arrow-right text-[10px] text-slate-400" />
                          <VehicleStatusBadge status={act.new_status} />
                        </span>
                      ) : (
                        act.new_status && <VehicleStatusBadge status={act.new_status} />
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {act.document_no ? `เลขที่เอกสาร: ${act.document_no}` : 'ไม่ระบุเลขที่เอกสาร'}
                      {act.start_date ? ` · วันที่ดำเนินการ ${formatThaiDate(act.start_date)}` : ''}
                      {act.expiry_date ? ` · สิ้นอายุใหม่ ${formatThaiDate(act.expiry_date)}` : ''}
                    </p>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {act.recorded_by_name}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">
                      {formatThaiDateTime(act.recorded_at)}
                    </p>
                  </div>
                </div>

                {(act.location || act.odometer_km != null || act.repair_cost != null) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {act.location && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] text-slate-600 dark:text-slate-300">
                        <i className="fa-solid fa-location-dot mr-1 text-[#6D28D9] dark:text-violet-300" />
                        {act.location}
                      </span>
                    )}
                    {act.odometer_km != null && (
                      <span className="px-2 py-0.5 rounded-lg bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] text-slate-600 dark:text-slate-300 font-mono">
                        <i className="fa-solid fa-gauge-high mr-1 text-[#6D28D9] dark:text-violet-300" />
                        {Number(act.odometer_km).toLocaleString('th-TH')} กม.
                      </span>
                    )}
                    {act.repair_cost != null && (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-500/12 text-amber-800 dark:text-amber-300 font-bold">
                        <i className="fa-solid fa-baht-sign mr-1" />
                        {Number(act.repair_cost).toLocaleString('th-TH', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}{' '}
                        บาท
                      </span>
                    )}
                  </div>
                )}

                {repairItems.length > 0 && (
                  <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5]/80 dark:border-[#3B2D66] p-2.5 space-y-1">
                    <p className="text-[10px] font-extrabold text-slate-500 dark:text-slate-400">
                      รายการซ่อม ({repairItems.length} รายการ)
                    </p>
                    <ul className="space-y-1">
                      {repairItems.map((item, itemIdx) => (
                        <li
                          key={`${item.description}-${itemIdx}`}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          <span className="truncate">
                            {itemIdx + 1}. {item.description}
                          </span>
                          <span className="font-mono font-bold shrink-0">
                            {Number(item.amount || 0).toLocaleString('th-TH', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}{' '}
                            บ.
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {act.details && (
                  <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">
                    {act.details}
                  </p>
                )}

                {act.remarks && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 italic whitespace-pre-wrap">
                    หมายเหตุ: {act.remarks}
                  </p>
                )}

                {act.file_url && (
                  <div className="pt-0.5">
                    <a
                      href={act.file_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#6D28D9] dark:text-violet-300 hover:underline"
                    >
                      <i className="fa-solid fa-paperclip" />
                      <span>{act.file_name?.trim() || 'เปิดดูเอกสารแนบ'}</span>
                    </a>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Bottom Pinned Pagination Bar */}
      <div className="shrink-0 px-5 py-3 bg-[#FAF8FF] dark:bg-[#251C42]/70 border-t border-[#E4DCF5] dark:border-[#3B2D66] flex flex-wrap items-center justify-between gap-2 text-xs">
        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          {totalCount === 0
            ? 'แสดง 0 รายการ'
            : `แสดง ${rangeStart}–${rangeEnd} จาก ${totalCount.toLocaleString('th-TH')} รายการ · หน้า ${safePage} / ${totalPages}`}
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPage(Math.max(1, safePage - 1))}
            disabled={safePage <= 1}
            className="px-3 py-1.5 rounded-xl border border-[#D8C7F7] dark:border-[#4C3985] bg-white dark:bg-[#1B1430] hover:bg-[#F3EEFF] dark:hover:bg-violet-950/50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-violet-200 text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-chevron-left text-[10px]" />
            <span>ย้อนกลับ</span>
          </button>
          <button
            type="button"
            onClick={() => setPage(Math.min(totalPages, safePage + 1))}
            disabled={safePage >= totalPages}
            className="px-3 py-1.5 rounded-xl border border-[#D8C7F7] dark:border-[#4C3985] bg-white dark:bg-[#1B1430] hover:bg-[#F3EEFF] dark:hover:bg-violet-950/50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-violet-200 text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>ถัดไป</span>
            <i className="fa-solid fa-chevron-right text-[10px]" />
          </button>
        </div>
      </div>
    </ResponsiveModal>
  );
}
