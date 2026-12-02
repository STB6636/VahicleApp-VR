import { useQuery } from '@tanstack/react-query';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import { vehicleService } from '@/services/vehicleService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import { formatAssetCodeDisplay } from '@/lib/vehicleFormUtils';
import { extractGoogleDriveId } from '@/services/driveBridgeService';
import { useAuthStore, isVehicleSuperAdmin } from '@/stores/useAuthStore';
import type { VehicleEnrichedRow } from '@/types/vehicle.types';

export interface VehicleDetailModalProps {
  vehicle: VehicleEnrichedRow | null;
  onClose: () => void;
  canManage: boolean;
  onEdit?: (vehicle: VehicleEnrichedRow) => void;
  onRecordActivity?: (vehicle: VehicleEnrichedRow) => void;
}

export function VehicleDetailModal({
  vehicle,
  onClose,
  canManage,
  onEdit,
  onRecordActivity,
}: VehicleDetailModalProps) {
  const user = useAuthStore((s) => s.user);
  const appPermission = useAuthStore((s) => s.appPermission);
  const isSuper = isVehicleSuperAdmin(user, appPermission);
  const { settings } = useAppSettings(Boolean(vehicle));

  const { data: activities = [], isLoading: loadingHistory } = useQuery({
    queryKey: QUERY_KEYS.activities(vehicle?.id),
    queryFn: () => vehicleService.listRecentActivities(20, vehicle?.id),
    enabled: Boolean(vehicle?.id),
  });

  if (!vehicle) return null;

  const status = vehicle.computed_status_code || vehicle.status_code;
  const days = vehicle.days_until_expiry;
  const canRecordForVehicle = Boolean(onRecordActivity && (status !== 'DISPOSED' || isSuper));
  const caretakerPosLevel = formatVehicleCaretakerPositionLevel(vehicle);
  const isOther = vehicle.asset_category === 'OTHER';
  const linkedVessels = Array.isArray(vehicle.linked_vessels) ? vehicle.linked_vessels : [];
  const docUrlToShow = isOther
    ? vehicle.license_doc_url || vehicle.latest_file_url
    : vehicle.latest_file_url;
  const formattedAssetCode = vehicle.asset_code ? formatAssetCodeDisplay(vehicle.asset_code) : '';
  const photoDriveId = extractGoogleDriveId(vehicle.photo_url);
  const photoThumbUrl = photoDriveId
    ? `https://drive.google.com/thumbnail?id=${photoDriveId}&sz=w800`
    : vehicle.photo_url || null;

  return (
    <ResponsiveModal
      open={Boolean(vehicle)}
      onClose={onClose}
      title={`${vehicle.vehicle_label}`}
      subtitle={`${vehicle.vehicle_code} · ${vehicle.vehicle_type_name}`}
      icon={
        isOther
          ? vehicle.vehicle_type_icon || 'fa-anchor'
          : vehicle.is_vessel
            ? 'fa-ship'
            : 'fa-car-side'
      }
      size="xl"
      footer={
        <>
          <button type="button" onClick={onClose} className="bma-btn-outline">
            ปิดหน้าต่าง
          </button>
          {canRecordForVehicle && onRecordActivity && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onRecordActivity(vehicle);
              }}
              className="bma-btn-outline border-violet-500/40 text-[#6D28D9] dark:text-violet-300"
            >
              <i className="fa-solid fa-clipboard-check" />
              <span>บันทึกกิจกรรม</span>
            </button>
          )}
          {canManage && onEdit && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onEdit(vehicle);
              }}
              className="bma-btn-primary"
            >
              <i className="fa-solid fa-pen-to-square" />
              <span>แก้ไขข้อมูล</span>
            </button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {/* Status Summary Banner */}
        <div className="rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">สถานะปัจจุบัน</p>
            <div className="flex items-center gap-2">
              <VehicleStatusBadge status={status} />
              {days !== null && status !== 'DISPOSED' && status !== 'DECOMMISSIONED' && (
                <span
                  className={`text-xs font-bold ${
                    days < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : days <= settings.warningDaysBefore
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {days < 0
                    ? `เกินกำหนด ${Math.abs(days)} วัน`
                    : days === 0
                      ? 'ครบกำหนดวันนี้'
                      : `คงเหลือ ${days} วัน`}
                </span>
              )}
            </div>
          </div>

          <div className="text-right">
            <p className="text-xs text-slate-500 dark:text-slate-400">วันสิ้นอายุล่าสุด</p>
            <p className="text-base font-extrabold text-slate-800 dark:text-white">
              {formatThaiDate(vehicle.current_expiry_date, 'long') || '-'}
            </p>
          </div>
        </div>

        {/* Detail Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
          <InfoItem label="รหัสยานพาหนะ" value={vehicle.vehicle_code} mono />
          <InfoItem label="ประเภท" value={vehicle.vehicle_type_name} />
          {formattedAssetCode && (
            <InfoItem label="หมายเลขครุภัณฑ์" value={formattedAssetCode} mono />
          )}

          {isOther ? (
            <>
              <InfoItem label="ชื่อเสาผูกเรือ / ชื่อทรัพย์สิน" value={vehicle.asset_name} />
              <InfoItem label="เลขที่ใบอนุญาต" value={vehicle.license_no} />
              <InfoItem label="วันที่อนุญาต" value={formatThaiDate(vehicle.license_issue_date, 'long')} />
              <InfoItem label="วันสิ้นอายุใบอนุญาต" value={formatThaiDate(vehicle.current_expiry_date, 'long')} />
            </>
          ) : vehicle.is_vessel ? (
            <>
              <InfoItem label="ชื่อเรือ" value={vehicle.vessel_name} />
              <InfoItem label="เลขที่ใบอนุญาตเรือ" value={vehicle.vessel_license_no} />
            </>
          ) : (
            <>
              <InfoItem label="หมายเลขทะเบียน" value={vehicle.license_plate} />
              <InfoItem label="จังหวัด" value={vehicle.province} />
              <InfoItem label="ยี่ห้อ (Brand)" value={vehicle.brand} />
              <InfoItem label="รุ่น (Model)" value={vehicle.model} />
              <InfoItem label="ปีที่จดทะเบียน" value={vehicle.model_year != null ? String(vehicle.model_year) : null} />
              <InfoItem label="ความจุกระบอกสูบ (CC)" value={vehicle.engine_cc != null ? `${vehicle.engine_cc.toLocaleString('th-TH')} CC` : null} />
              <InfoItem label="ราคา" value={vehicle.price != null ? `${Number(vehicle.price).toLocaleString('th-TH')} บาท` : null} />
            </>
          )}

          <InfoItem label="วันที่ได้มา" value={formatThaiDate(vehicle.acquisition_date, 'long')} />
          {vehicle.status_code === 'DISPOSED' && (
            <InfoItem label="วันที่จำหน่าย" value={formatThaiDate(vehicle.disposal_date, 'long')} danger />
          )}
          <InfoItem label="สำนักงาน (Lv2)" value={vehicle.office_name} />
          <InfoItem label="ฝ่าย / ส่วน (Lv3)" value={vehicle.department_name} />
          <InfoItem label="กลุ่มงาน (Lv4)" value={vehicle.division_name} />
          <InfoItem label="ผู้ดูแลยานพาหนะ" value={vehicle.caretaker_name} />
          <InfoItem label="ตำแหน่งและระดับผู้ดูแล" value={caretakerPosLevel} />
        </div>

        {vehicle.photo_url && (
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 dark:text-slate-200">
                <i className="fa-solid fa-image text-[#6D28D9] dark:text-violet-300" />
                <span>รูปยานพาหนะ</span>
              </div>
              <a
                href={vehicle.photo_url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition inline-flex items-center gap-1.5"
              >
                <i className="fa-solid fa-up-right-from-square" />
                <span>เปิดรูปเต็มใน Google Drive</span>
              </a>
            </div>
            <div className="rounded-xl bg-white dark:bg-[#1B1430] border border-[#E4DCF5]/80 dark:border-[#3B2D66] p-2 flex items-center justify-center overflow-hidden">
              <img
                src={photoThumbUrl || vehicle.photo_url}
                alt={vehicle.vehicle_label}
                loading="lazy"
                className="max-h-72 w-auto max-w-full rounded-lg object-contain"
              />
            </div>
          </div>
        )}

        {docUrlToShow && (
          <div className="rounded-xl border border-[#D8C7F7] dark:border-[#4C3985] bg-[#F3EEFF]/70 dark:bg-violet-950/30 px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-bold text-[#6D28D9] dark:text-violet-200">
              <i className="fa-solid fa-file-pdf text-base" />
              <span>
                {isOther ? 'เอกสารหลักฐานใบอนุญาต (Google Drive)' : 'เอกสารแนบล่าสุด (Google Drive)'}
              </span>
            </div>
            <a
              href={docUrlToShow}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition"
            >
              <i className="fa-solid fa-up-right-from-square mr-1.5" />
              เปิดดูเอกสาร
            </a>
          </div>
        )}

        {isOther && (
          <div className="space-y-2">
            <h4 className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-2">
              <i className="fa-solid fa-ship text-[#6D28D9] dark:text-violet-300" />
              รายการเรือที่ผูก ({linkedVessels.length} ลำ)
            </h4>
            {linkedVessels.length === 0 ? (
              <p className="text-xs text-slate-400 py-3 text-center rounded-xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66]">
                ยังไม่มีรายการเรือที่ผูกกับเสาผูกเรือนี้
              </p>
            ) : (
              <div className="divide-y divide-violet-100/70 dark:divide-[#3B2D66] rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] overflow-hidden">
                {linkedVessels.map((lv, idx) => {
                  const vName = lv.vessel_name || lv.vessel_name_manual || '-';
                  const vLic = lv.vessel_license_no || lv.vessel_license_no_manual || null;
                  return (
                    <div
                      key={lv.id || `lv-${idx}`}
                      className="px-3.5 py-2.5 bg-white dark:bg-[#1B1430] flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-[#F3EEFF] dark:bg-violet-900/50 text-[#6D28D9] dark:text-violet-300 text-[11px] font-extrabold inline-flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-800 dark:text-white truncate">
                            {vName}
                            {vLic && (
                              <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                ({vLic})
                              </span>
                            )}
                          </p>
                          {lv.note && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">{lv.note}</p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          lv.vessel_vehicle_id
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-violet-500/12 text-[#6D28D9] dark:text-violet-300'
                        }`}
                      >
                        {lv.vessel_vehicle_id ? 'เรือในระบบ' : 'กรอกชื่อเอง'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {vehicle.remarks && (
          <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-3.5">
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">หมายเหตุ</p>
            <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap">{vehicle.remarks}</p>
          </div>
        )}

        {/* Activity Timeline */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-2">
            <i className="fa-solid fa-clock-rotate-left text-[#6D28D9] dark:text-violet-300" />
            ประวัติการต่อภาษีและกิจกรรมของยานพาหนะนี้ ({activities.length})
          </h4>
          {loadingHistory ? (
            <p className="text-xs text-slate-400 py-4 text-center">กำลังโหลดประวัติกิจกรรม...</p>
          ) : activities.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center rounded-xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66]">
              ยังไม่มีประวัติกิจกรรมสำหรับยานพาหนะรายการนี้
            </p>
          ) : (
            <div className="divide-y divide-violet-100/70 dark:divide-[#3B2D66] rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] overflow-hidden">
              {activities.map((act) => (
                <div key={act.id} className="px-3.5 py-2.5 bg-white dark:bg-[#1B1430] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-bold text-slate-800 dark:text-white">
                      {act.activity_label_th}{' '}
                      <span className="font-mono text-[11px] text-slate-400">({act.activity_code})</span>
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      เอกสาร: {act.document_no || '-'}
                      {act.expiry_date ? ` · สิ้นอายุใหม่ ${formatThaiDate(act.expiry_date)}` : ''}
                      {act.location ? ` · สถานที่ ${act.location}` : ''}
                    </p>
                    {act.details && <p className="text-slate-600 dark:text-slate-300">{act.details}</p>}
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="text-[11px] text-slate-500">{act.recorded_by_name}</p>
                    <p className="font-mono text-[10px] text-slate-400">{formatThaiDateTime(act.recorded_at)}</p>
                    {act.file_url && (
                      <a
                        href={act.file_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 dark:text-sky-400 hover:underline"
                      >
                        <i className="fa-solid fa-paperclip" />
                        เอกสารแนบ
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ResponsiveModal>
  );
}

function InfoItem({
  label,
  value,
  mono = false,
  danger = false,
}: {
  label: string;
  value?: string | null;
  mono?: boolean;
  danger?: boolean;
}) {
  return (
    <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#251C42]/70 border border-[#E4DCF5]/80 dark:border-[#3B2D66] px-3 py-2">
      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">{label}</p>
      <p
        className={`text-xs font-bold mt-0.5 break-words ${
          danger ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'
        } ${mono ? 'font-mono' : ''}`}
      >
        {value || '-'}
      </p>
    </div>
  );
}
