import { Fragment, useMemo, useState } from 'react';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { buildForm6Entries } from '@/features/vehicle-print/form6CanvasRenderer';
import { openForm6PrintTab } from '@/features/vehicle-print/vehiclePrintNavigation';
import {
  formatThaiDateShort,
  splitBahtSatang,
  toThaiDigits,
} from '@/features/vehicle-print/vehiclePrintUtils';
import { getTodayIsoBangkok } from '@/lib/thaiDate';
import { useUiStore } from '@/stores/useUiStore';
import type { VehicleActivityRow, VehicleEnrichedRow } from '@/types/vehicle.types';

export interface MaintenanceForm6ModalProps {
  vehicle: VehicleEnrichedRow | null;
  activities: VehicleActivityRow[];
  isLoadingActivities?: boolean;
  onClose: () => void;
}

function resolveVehicleDisplayName(v: VehicleEnrichedRow): string {
  const brandModel = [v.brand?.trim(), v.model?.trim()].filter(Boolean).join(' ');
  if (brandModel) return brandModel;
  return v.vehicle_type_name?.trim() || v.vehicle_label || '-';
}

function resolveVehicleDisplayPlate(v: VehicleEnrichedRow): string {
  const plate = [v.license_plate?.trim(), v.province?.trim()].filter(Boolean).join(' ');
  return plate || v.vessel_license_no?.trim() || v.vehicle_label || '-';
}

export function MaintenanceForm6Modal({
  vehicle,
  activities,
  isLoadingActivities = false,
  onClose,
}: MaintenanceForm6ModalProps) {
  const showToast = useUiStore((s) => s.showToast);
  const [useThaiNumerals, setUseThaiNumerals] = useState(true);

  const entries = useMemo(() => buildForm6Entries(activities), [activities]);

  const totalCost = useMemo(() => {
    let sum = 0;
    let hasAnyAmount = false;
    for (const entry of entries) {
      for (const item of entry.items) {
        if (item.amount !== null && Number.isFinite(item.amount)) {
          sum += item.amount;
          hasAnyAmount = true;
        }
      }
    }
    return hasAnyAmount ? Math.round(sum * 100) / 100 : null;
  }, [entries]);

  const totalParts = useMemo(() => splitBahtSatang(totalCost), [totalCost]);

  const vehicleName = vehicle ? resolveVehicleDisplayName(vehicle) : '-';
  const vehiclePlate = vehicle ? resolveVehicleDisplayPlate(vehicle) : '-';
  const orgSummary = vehicle
    ? Array.from(
        new Set([vehicle.office_name?.trim(), vehicle.department_name?.trim()].filter(Boolean))
      ).join(' · ')
    : '';

  const handlePrintForm6 = () => {
    if (!vehicle) return;
    const win = openForm6PrintTab(vehicle.id, {
      vehicle,
      activities,
      printedAtIso: getTodayIsoBangkok(),
    });
    if (!win) {
      showToast(
        'เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตการเปิดแท็บใหม่เพื่อพิมพ์เอกสาร',
        'warning'
      );
    }
  };

  return (
    <ResponsiveModal
      open={Boolean(vehicle)}
      onClose={onClose}
      title="แบบ ๖ — รายละเอียดการซ่อมบำรุง"
      subtitle={vehicle ? `รถ ${vehicleName} · หมายเลขทะเบียน ${vehiclePlate}` : undefined}
      icon="fa-screwdriver-wrench"
      size="2xl"
      footer={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={useThaiNumerals}
              onChange={(e) => setUseThaiNumerals(e.target.checked)}
              className="rounded border-violet-300 text-[#6D28D9] focus:ring-[#7C3AED]"
            />
            <span>แสดงตัวเลขไทย (๑ ๒ ๓)</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] text-xs font-bold text-slate-600 dark:text-slate-200 hover:bg-violet-50 dark:hover:bg-[#251C42] transition"
            >
              ปิดหน้าต่าง
            </button>
            <button
              type="button"
              onClick={handlePrintForm6}
              disabled={!vehicle || isLoadingActivities}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#7C3AED] to-[#8B5CF6] hover:brightness-110 text-white text-xs font-extrabold shadow-md transition inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <i className="fa-solid fa-print text-[#F6DE51]" />
              <span>พิมพ์รายงาน (แบบ 6)</span>
            </button>
          </div>
        </div>
      }
    >
      {vehicle && (
        <div className="space-y-4 font-['Sarabun',sans-serif]">
          {/* Official แบบ ๖ Vehicle Header Card */}
          <div className="rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42]/70 border border-[#E4DCF5] dark:border-[#3B2D66] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-violet-500/15 text-[#5B21B6] dark:text-violet-200">
                  {vehicle.vehicle_code}
                </span>
                {orgSummary && (
                  <span className="text-xs text-slate-500 dark:text-slate-300">{orgSummary}</span>
                )}
              </div>
              <span className="text-sm font-extrabold text-slate-800 dark:text-white">
                {useThaiNumerals ? 'แบบ ๖' : 'แบบ 6'}
              </span>
            </div>

            <div className="text-center space-y-1 pt-1">
              <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
                รายละเอียดการซ่อมบำรุง
              </h4>
              <p className="text-xs sm:text-sm font-bold text-slate-700 dark:text-violet-100">
                รถ{' '}
                <span className="underline decoration-dotted underline-offset-4 px-2 text-[#5B21B6] dark:text-violet-200">
                  {toThaiDigits(vehicleName, useThaiNumerals)}
                </span>{' '}
                หมายเลขทะเบียน{' '}
                <span className="underline decoration-dotted underline-offset-4 px-2 text-[#5B21B6] dark:text-violet-200">
                  {toThaiDigits(vehiclePlate, useThaiNumerals)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] font-bold">
                <i className="fa-solid fa-wrench text-[#6D28D9] dark:text-violet-300 text-[10px]" />
                <span>
                  ประวัติการซ่อมบำรุง{' '}
                  {toThaiDigits(entries.length.toLocaleString('en-US'), useThaiNumerals)} ครั้ง
                </span>
              </span>
              {totalCost !== null && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] font-bold">
                  <i className="fa-solid fa-baht-sign text-emerald-600 dark:text-emerald-400 text-[10px]" />
                  <span>
                    ค่าซ่อมสะสม{' '}
                    {toThaiDigits(`${totalParts.baht}.${totalParts.satang}`, useThaiNumerals)} บาท
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* 7-Column Official แบบ ๖ Table */}
          {isLoadingActivities ? (
            <div className="py-10 text-center text-xs text-slate-400">
              <i className="fa-solid fa-spinner fa-spin mr-1.5" />
              กำลังโหลดประวัติการซ่อมบำรุง...
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66]">
              <table className="w-full min-w-[780px] text-xs border-collapse">
                <thead>
                  <tr className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-100 border-b border-[#C4B5FD] dark:border-[#4C3B80]">
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[58px]"
                    >
                      ลำดับที่
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[112px]"
                    >
                      เลขระยะทางเมื่อเข้าซ่อม
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66]"
                    >
                      รายการซ่อม
                    </th>
                    <th
                      colSpan={2}
                      className="p-2 text-center font-extrabold border-r border-b border-[#E4DCF5] dark:border-[#3B2D66]"
                    >
                      จำนวนเงิน
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[17%]"
                    >
                      สถานที่ซ่อม
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[108px]"
                    >
                      วันตรวจรับ
                    </th>
                    <th rowSpan={2} className="p-2.5 text-center font-extrabold w-[16%]">
                      หมายเหตุ
                    </th>
                  </tr>
                  <tr className="bg-[#F3EEFF] dark:bg-[#251C42] text-violet-950 dark:text-violet-100 border-b-2 border-[#C4B5FD] dark:border-[#4C3B80]">
                    <th className="py-1.5 px-2 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[96px]">
                      บาท
                    </th>
                    <th className="py-1.5 px-2 text-center font-extrabold border-r border-[#E4DCF5] dark:border-[#3B2D66] w-[52px]">
                      สต.
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4DCF5] dark:divide-[#3B2D66]">
                  {entries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-10 text-center text-slate-400">
                        <i className="fa-solid fa-clipboard-list text-2xl opacity-40 mb-2 block" />
                        <p className="font-semibold">ยังไม่มีประวัติการซ่อมบำรุงสำหรับยานพาหนะคันนี้</p>
                        <p className="text-[11px] mt-1">
                          คุณยังสามารถกด &ldquo;พิมพ์รายงาน (แบบ 6)&rdquo; เพื่อพิมพ์แบบฟอร์มเปล่าสำหรับกรอกข้อมูลได้
                        </p>
                      </td>
                    </tr>
                  ) : (
                    entries.map((entry) => {
                      const itemCount = entry.items.length;
                      const odoText =
                        entry.odometerKm !== null && Number.isFinite(entry.odometerKm)
                          ? toThaiDigits(entry.odometerKm.toLocaleString('en-US'), useThaiNumerals)
                          : '-';
                      const inspectionText = entry.inspectionDateIso
                        ? formatThaiDateShort(entry.inspectionDateIso, useThaiNumerals)
                        : '-';

                      return (
                        <Fragment key={`entry-${entry.seq}`}>
                          {entry.items.map((item, idx) => {
                            const { baht, satang } = splitBahtSatang(item.amount);
                            const isFirst = idx === 0;
                            const isLast = idx === itemCount - 1;
                            const itemBorder = isLast
                              ? 'border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]'
                              : 'border-b border-dashed border-[#E4DCF5] dark:border-[#3B2D66]/80';

                            return (
                              <tr
                                key={`entry-${entry.seq}-item-${idx}`}
                                className="hover:bg-violet-50/40 dark:hover:bg-[#251C42]/50 transition"
                              >
                                {isFirst && (
                                  <>
                                    <td
                                      rowSpan={itemCount}
                                      className="p-2.5 text-center align-top font-semibold text-slate-700 dark:text-slate-200 border-r border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]"
                                    >
                                      {toThaiDigits(entry.seq, useThaiNumerals)}
                                    </td>
                                    <td
                                      rowSpan={itemCount}
                                      className="p-2.5 text-right align-top text-slate-700 dark:text-slate-200 whitespace-nowrap border-r border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]"
                                    >
                                      {odoText}
                                    </td>
                                  </>
                                )}

                                <td
                                  className={`p-2.5 align-top text-slate-800 dark:text-slate-100 border-r border-[#E4DCF5] dark:border-[#3B2D66] ${itemBorder}`}
                                >
                                  {toThaiDigits(item.description || '-', useThaiNumerals)}
                                </td>
                                <td
                                  className={`p-2.5 text-right align-top font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap border-r border-[#E4DCF5] dark:border-[#3B2D66] ${itemBorder}`}
                                >
                                  {toThaiDigits(baht, useThaiNumerals)}
                                </td>
                                <td
                                  className={`p-2.5 text-center align-top text-slate-700 dark:text-slate-200 whitespace-nowrap border-r border-[#E4DCF5] dark:border-[#3B2D66] ${itemBorder}`}
                                >
                                  {toThaiDigits(satang, useThaiNumerals)}
                                </td>

                                {isFirst && (
                                  <>
                                    <td
                                      rowSpan={itemCount}
                                      className="p-2.5 align-top whitespace-pre-line break-words text-slate-700 dark:text-slate-200 border-r border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]"
                                    >
                                      {toThaiDigits(entry.location || '-', useThaiNumerals)}
                                    </td>
                                    <td
                                      rowSpan={itemCount}
                                      className="p-2.5 text-center align-top whitespace-nowrap font-semibold text-slate-800 dark:text-slate-100 border-r border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]"
                                    >
                                      {inspectionText}
                                    </td>
                                    <td
                                      rowSpan={itemCount}
                                      className="p-2.5 align-top whitespace-pre-line break-words text-slate-600 dark:text-slate-300 border-b border-[#C4B5FD]/80 dark:border-[#4C3B80]"
                                    >
                                      {entry.remarks ? toThaiDigits(entry.remarks, useThaiNumerals) : ''}
                                    </td>
                                  </>
                                )}
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
                {entries.length > 0 && totalCost !== null && (
                  <tfoot>
                    <tr className="bg-[#FAF8FF] dark:bg-[#251C42]/70 border-t-2 border-[#C4B5FD] dark:border-[#4C3B80] font-extrabold text-slate-800 dark:text-white">
                      <td
                        colSpan={3}
                        className="p-2.5 text-right border-r border-[#E4DCF5] dark:border-[#3B2D66]"
                      >
                        รวมค่าซ่อมบำรุงทั้งสิ้น
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap border-r border-[#E4DCF5] dark:border-[#3B2D66] text-[#5B21B6] dark:text-violet-300">
                        {toThaiDigits(totalParts.baht, useThaiNumerals)}
                      </td>
                      <td className="p-2.5 text-center whitespace-nowrap border-r border-[#E4DCF5] dark:border-[#3B2D66] text-[#5B21B6] dark:text-violet-300">
                        {toThaiDigits(totalParts.satang, useThaiNumerals)}
                      </td>
                      <td
                        colSpan={3}
                        className="p-2.5 text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                      >
                        บาท
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      )}
    </ResponsiveModal>
  );
}

export default MaintenanceForm6Modal;
