import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { VehicleStatusBadge } from '@/components/common/VehicleStatusBadge';
import {
  VehiclePhotoLightbox,
  getDriveDownloadUrl,
  getDrivePhotoDisplayUrl,
  getDrivePhotoThumbUrl,
  printVehiclePhotos,
} from '@/components/vehicles/VehiclePhotoLightbox';
import { VehicleActivitiesAllModal } from '@/components/vehicles/VehicleActivitiesAllModal';
import { vehicleService } from '@/services/vehicleService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import {
  formatAssetCodeDisplay,
  formatConsolidatedOrg,
  resolveVehiclePhotoUrls,
} from '@/lib/vehicleFormUtils';
import { printVehicleActivitiesReport } from '@/lib/printVehicleActivities';
import { useAuthStore, isVehicleSuperAdmin } from '@/stores/useAuthStore';
import type {
  ActivityTypeCode,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';

export interface VehicleDetailModalProps {
  vehicle: VehicleEnrichedRow | null;
  onClose: () => void;
  canManage: boolean;
  onEdit?: (vehicle: VehicleEnrichedRow) => void;
  onRecordActivity?: (vehicle: VehicleEnrichedRow) => void;
}

type DetailTabKey = 'general' | 'documents' | 'photos' | 'activities';

interface DedupedDocumentItem {
  url: string;
  title: string;
  source: string;
  recordedAt?: string | null;
}

function buildProfileTitle(vehicle: VehicleEnrichedRow): string {
  const isVessel = vehicle.asset_category === 'VESSEL' || vehicle.is_vessel;
  const isOther = vehicle.asset_category === 'OTHER';

  if (isVessel) {
    return vehicle.vessel_name?.trim() || vehicle.vehicle_label?.trim() || 'เรือ';
  }
  if (isOther) {
    const joined = [vehicle.vehicle_type_name?.trim(), vehicle.asset_name?.trim()]
      .filter(Boolean)
      .join(' ');
    return joined || vehicle.vehicle_label?.trim() || 'ทรัพย์สิน';
  }
  const joined = [
    vehicle.vehicle_type_name?.trim(),
    vehicle.license_plate?.trim(),
    vehicle.province?.trim(),
  ]
    .filter(Boolean)
    .join(' ');
  return joined || vehicle.vehicle_label?.trim() || 'ยานพาหนะ';
}

function buildProfileSubtitle(vehicle: VehicleEnrichedRow): string {
  const dept = vehicle.department_name?.trim() || '';
  const div = vehicle.division_name?.trim() || '';
  const office = vehicle.office_name?.trim() || '';

  const orgParts = Array.from(new Set([dept, div].filter(Boolean)));
  const orgText = orgParts.length > 0 ? orgParts.join(' / ') : office;

  const caretaker = vehicle.caretaker_name?.trim() || '';
  return [caretaker, orgText].filter(Boolean).join(' · ');
}

function formatUsageTypeLabel(usageType?: VehicleEnrichedRow['vehicle_usage_type']): string | null {
  if (usageType === 'POSITION') return 'รถประจำตำแหน่ง (แบบ 1)';
  if (usageType === 'CENTRAL') return 'ส่วนกลาง/รถรับรอง (แบบ 2)';
  return null;
}

function getActivityMeta(type: ActivityTypeCode): { icon: string; dotClass: string; badgeClass: string } {
  switch (type) {
    case 'TAX_RENEWAL':
      return {
        icon: 'fa-file-circle-check',
        dotClass: 'bg-emerald-500 text-white',
        badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      };
    case 'MAINTENANCE_SEND':
      return {
        icon: 'fa-wrench',
        dotClass: 'bg-amber-500 text-white',
        badgeClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'MAINTENANCE_COMPLETE':
      return {
        icon: 'fa-circle-check',
        dotClass: 'bg-sky-500 text-white',
        badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    case 'DECOMMISSION':
    case 'DISPOSE':
      return {
        icon: 'fa-ban',
        dotClass: 'bg-rose-500 text-white',
        badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        icon: 'fa-rotate-left',
        dotClass: 'bg-violet-600 text-white',
        badgeClass: 'bg-violet-500/15 text-[#6D28D9] dark:text-violet-300',
      };
  }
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

  const [activeTab, setActiveTab] = useState<DetailTabKey>('general');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [allActivitiesOpen, setAllActivitiesOpen] = useState(false);
  const [isPrintingAlbum, setIsPrintingAlbum] = useState(false);
  const [isPrintingActivities, setIsPrintingActivities] = useState(false);

  // Reset tab, lightbox & nested activities modal state whenever a different vehicle is opened
  useEffect(() => {
    setActiveTab('general');
    setLightboxIndex(null);
    setAllActivitiesOpen(false);
  }, [vehicle?.id]);

  const { data: activities = [], isLoading: loadingHistory } = useQuery({
    queryKey: QUERY_KEYS.activities(vehicle?.id, 500),
    queryFn: () => vehicleService.listRecentActivities(500, vehicle?.id),
    enabled: Boolean(vehicle?.id),
  });

  const photos = useMemo(() => resolveVehiclePhotoUrls(vehicle), [vehicle]);

  const documents = useMemo<DedupedDocumentItem[]>(() => {
    if (!vehicle) return [];
    const seen = new Set<string>();
    const list: DedupedDocumentItem[] = [];

    const pushDoc = (url: string | null | undefined, title: string, source: string, recordedAt?: string | null) => {
      const trimmed = typeof url === 'string' ? url.trim() : '';
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      list.push({ url: trimmed, title, source, recordedAt });
    };

    const isOtherCat = vehicle.asset_category === 'OTHER';
    pushDoc(
      vehicle.license_doc_url,
      isOtherCat ? 'เอกสารหลักฐานใบอนุญาต' : 'เอกสารใบอนุญาต / ทะเบียน',
      'ข้อมูลหลัก'
    );

    for (const act of activities) {
      if (act.file_url?.trim()) {
        const label =
          act.file_name?.trim() ||
          `${act.activity_label_th}${act.document_no ? ` (เลขที่ ${act.document_no})` : ''}`;
        pushDoc(act.file_url, label, act.activity_label_th, act.recorded_at);
      }
    }

    pushDoc(
      vehicle.latest_file_url,
      isOtherCat ? 'เอกสารแนบล่าสุด' : 'เอกสารแนบล่าสุดของยานพาหนะ',
      'ข้อมูลหลัก'
    );

    return list;
  }, [vehicle, activities]);

  if (!vehicle) return null;

  const isOther = vehicle.asset_category === 'OTHER';
  const isVessel = vehicle.asset_category === 'VESSEL' || vehicle.is_vessel;
  const status = vehicle.computed_status_code || vehicle.status_code;
  const days = vehicle.days_until_expiry;
  const canRecordForVehicle = Boolean(onRecordActivity && (status !== 'DISPOSED' || isSuper));
  const caretakerPosLevel = formatVehicleCaretakerPositionLevel(vehicle);
  const linkedVessels = Array.isArray(vehicle.linked_vessels) ? vehicle.linked_vessels : [];
  const formattedAssetCode = vehicle.asset_code ? formatAssetCodeDisplay(vehicle.asset_code) : '';
  const usageTypeLabel = !isOther && !isVessel ? formatUsageTypeLabel(vehicle.vehicle_usage_type) : null;

  const profileTitle = buildProfileTitle(vehicle);
  const profileSubtitle = buildProfileSubtitle(vehicle);

  const consolidatedOrg = formatConsolidatedOrg(vehicle);
  const plateWithProvince = [vehicle.license_plate?.trim(), vehicle.province?.trim()]
    .filter(Boolean)
    .join(' ');
  const brandModelBase = [vehicle.brand?.trim(), vehicle.model?.trim()].filter(Boolean).join(' ');
  const specExtras = [
    vehicle.model_year != null ? `ปี ${vehicle.model_year}` : '',
    vehicle.engine_cc != null ? `${vehicle.engine_cc.toLocaleString('th-TH')} CC` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const brandModelSummary = brandModelBase
    ? specExtras
      ? `${brandModelBase} (${specExtras})`
      : brandModelBase
    : specExtras || null;
  const typeWithUsage = [vehicle.vehicle_type_name?.trim(), usageTypeLabel]
    .filter(Boolean)
    .join(' · ');
  const caretakerFullDisplay = vehicle.caretaker_name?.trim()
    ? caretakerPosLevel
      ? `${vehicle.caretaker_name.trim()} (${caretakerPosLevel})`
      : vehicle.caretaker_name.trim()
    : null;
  const priceDisplay =
    vehicle.price != null ? `${Number(vehicle.price).toLocaleString('th-TH')} บาท` : null;
  const acquisitionDisplay = formatThaiDate(vehicle.acquisition_date, 'long') || null;
  const disposalDisplay =
    status === 'DISPOSED' || vehicle.disposal_date
      ? formatThaiDate(vehicle.disposal_date, 'long') || '-'
      : null;
  const latestTwoActivities = activities.slice(0, 2);

  const handlePrintAllPhotos = async () => {
    if (photos.length === 0 || isPrintingAlbum) return;
    setIsPrintingAlbum(true);
    try {
      await printVehiclePhotos({
        photos,
        vehicleTitle: profileTitle,
        vehicleSubtitle: profileSubtitle || undefined,
      });
    } finally {
      setIsPrintingAlbum(false);
    }
  };

  const handlePrintActivitiesReport = async () => {
    if (isPrintingActivities) return;
    setIsPrintingActivities(true);
    try {
      await printVehicleActivitiesReport({
        vehicle,
        activities,
        reportHeaderOrg: settings.reportHeaderOrg,
        reportHeaderSub: settings.reportHeaderSub,
      });
    } finally {
      setIsPrintingActivities(false);
    }
  };

  const tabs: Array<{ key: DetailTabKey; label: string; icon: string; count?: number }> = [
    { key: 'general', label: 'ข้อมูลทั่วไป', icon: 'fa-id-card' },
    { key: 'documents', label: 'เอกสาร', icon: 'fa-file-lines', count: documents.length },
    { key: 'photos', label: 'รูปภาพ', icon: 'fa-images', count: photos.length },
    { key: 'activities', label: 'ประวัติกิจกรรม', icon: 'fa-clock-rotate-left', count: activities.length },
  ];

  return (
    <>
      <ResponsiveModal
        open={Boolean(vehicle)}
        onClose={onClose}
        title={profileTitle}
        subtitle={profileSubtitle || undefined}
        icon={
          isOther
            ? vehicle.vehicle_type_icon || 'fa-anchor'
            : isVessel
              ? 'fa-ship'
              : 'fa-car-side'
        }
        size="xl"
        panelClassName="h-[92dvh] sm:h-[660px] sm:max-h-[90dvh]"
        bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
        preventBackdropClose={lightboxIndex !== null || allActivitiesOpen}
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
        {/* Pinned 4-Tab Bar */}
        <div
          role="tablist"
          aria-label="หมวดหมู่ข้อมูลยานพาหนะ"
          className="shrink-0 px-5 pt-3 pb-2 border-b border-[#E4DCF5] dark:border-[#3B2D66] flex items-center gap-1.5 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition inline-flex items-center gap-2 shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#6D28D9] text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-[#F3EEFF] dark:hover:bg-[#251C42]'
                }`}
              >
                <i className={`fa-solid ${tab.icon}`} />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold leading-none ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-[#EDE9FE] dark:bg-[#3B2D66] text-[#6D28D9] dark:text-violet-200'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Scrollable Tab Content Pane */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {/* TAB 1: ข้อมูลทั่วไป (Compact Resume Layout) */}
          {activeTab === 'general' && (
            <div className="space-y-3">
              {/* Compact Status + Expiry Strip */}
              <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <VehicleStatusBadge status={status} />
                  {typeof days === 'number' &&
                    Number.isFinite(days) &&
                    status !== 'DISPOSED' &&
                    status !== 'DECOMMISSIONED' && (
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

                <div className="flex items-baseline gap-1.5 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">วันสิ้นอายุล่าสุด:</span>
                  <span className="font-extrabold text-slate-800 dark:text-white">
                    {formatThaiDate(vehicle.current_expiry_date, 'long') || '-'}
                  </span>
                </div>
              </div>

              {/* Consolidated Hairline 2-Column Resume */}
              <div className="rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430] divide-y divide-[#EDE9FE] dark:divide-[#2F2352] overflow-hidden">
                {isOther ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="ชื่อเสาผูกเรือ / ชื่อทรัพย์สิน" value={vehicle.asset_name} />
                      <ResumeRowCell label="ประเภท" value={vehicle.vehicle_type_name} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="เลขที่ใบอนุญาต" value={vehicle.license_no} />
                      <ResumeRowCell
                        label="วันที่อนุญาต"
                        value={formatThaiDate(vehicle.license_issue_date, 'long')}
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="หมายเลขครุภัณฑ์" value={formattedAssetCode} mono />
                      <ResumeRowCell label="วันที่ได้มา" value={acquisitionDisplay} />
                    </div>
                  </>
                ) : isVessel ? (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="ชื่อเรือ" value={vehicle.vessel_name} />
                      <ResumeRowCell label="ประเภท" value={vehicle.vehicle_type_name} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="เลขที่ใบอนุญาตเรือ" value={vehicle.vessel_license_no} />
                      <ResumeRowCell label="หมายเลขครุภัณฑ์" value={formattedAssetCode} mono />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="ราคา" value={priceDisplay} />
                      <ResumeRowCell label="วันที่ได้มา" value={acquisitionDisplay} />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="หมายเลขทะเบียน" value={plateWithProvince} />
                      <ResumeRowCell label="ประเภท" value={typeWithUsage} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="ยี่ห้อ / รุ่น" value={brandModelSummary} />
                      <ResumeRowCell label="หมายเลขครุภัณฑ์" value={formattedAssetCode} mono />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#EDE9FE] dark:divide-[#2F2352]">
                      <ResumeRowCell label="ราคา" value={priceDisplay} />
                      <ResumeRowCell label="วันที่ได้มา" value={acquisitionDisplay} />
                    </div>
                  </>
                )}

                {disposalDisplay && (
                  <ResumeRowCell label="วันที่จำหน่าย" value={disposalDisplay} danger />
                )}

                <ResumeRowCell label="สังกัด" value={consolidatedOrg} />
                <ResumeRowCell label="ผู้ดูแล" value={caretakerFullDisplay} />

                {vehicle.remarks && (
                  <div className="px-3.5 py-2">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      หมายเหตุ
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap mt-0.5 leading-snug">
                      {vehicle.remarks}
                    </p>
                  </div>
                )}
              </div>

              {/* Compact Linked Vessels (เฉพาะ OTHER / เสาผูกเรือ) */}
              {isOther && (
                <div className="rounded-xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#1B1430] overflow-hidden">
                  <div className="px-3.5 py-2 bg-[#FAF8FF] dark:bg-[#251C42]/70 border-b border-[#EDE9FE] dark:border-[#2F2352] flex items-center justify-between text-xs font-extrabold text-slate-700 dark:text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <i className="fa-solid fa-ship text-[#6D28D9] dark:text-violet-300" />
                      <span>รายการเรือที่ผูก ({linkedVessels.length} ลำ)</span>
                    </span>
                  </div>
                  {linkedVessels.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 text-center">
                      ยังไม่มีรายการเรือที่ผูกกับเสาผูกเรือนี้
                    </p>
                  ) : (
                    <div className="divide-y divide-[#EDE9FE] dark:divide-[#2F2352]">
                      {linkedVessels.map((lv, idx) => {
                        const vName = lv.vessel_name || lv.vessel_name_manual || '-';
                        const vLic = lv.vessel_license_no || lv.vessel_license_no_manual || null;
                        return (
                          <div
                            key={lv.id || `lv-${idx}`}
                            className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-5 h-5 rounded-full bg-[#F3EEFF] dark:bg-violet-900/50 text-[#6D28D9] dark:text-violet-300 text-[10px] font-extrabold inline-flex items-center justify-center shrink-0">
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
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {lv.note}
                                  </p>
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
            </div>
          )}

          {/* TAB 2: เอกสาร */}
          {activeTab === 'documents' && (
            <div className="space-y-3">
              {documents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF]/60 dark:bg-[#251C42]/40 py-10 px-4 text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-lg">
                    <i className="fa-solid fa-folder-open" />
                  </div>
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    ยังไม่มีเอกสารแนบ
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    เมื่อมีการแนบเอกสารใบอนุญาตหรือเอกสารจากประวัติกิจกรรม รายการจะแสดงที่นี่
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {documents.map((doc, idx) => {
                    const isPdf = /\.pdf(\?|$)/i.test(doc.title) || /\.pdf(\?|$)/i.test(doc.url);
                    const downloadUrl = getDriveDownloadUrl(doc.url);
                    return (
                      <div
                        key={`${doc.url}-${idx}`}
                        className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#251C42]/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-10 h-10 rounded-xl bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center shrink-0">
                            <i className={`fa-solid ${isPdf ? 'fa-file-pdf' : 'fa-file-lines'} text-base`} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-slate-800 dark:text-white truncate">
                              {doc.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="px-2 py-0.5 rounded-full bg-violet-500/10 text-[#6D28D9] dark:text-violet-300 font-semibold">
                                {doc.source}
                              </span>
                              {doc.recordedAt && (
                                <span className="font-mono text-[10px]">
                                  {formatThaiDateTime(doc.recordedAt)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold transition inline-flex items-center gap-1.5"
                          >
                            <i className="fa-solid fa-up-right-from-square" />
                            <span>เปิดดู</span>
                          </a>
                          <a
                            href={downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download
                            className="px-3 py-1.5 rounded-xl border border-[#D8C7F7] dark:border-[#4C3985] bg-[#FAF8FF] dark:bg-[#1B1430] hover:bg-[#F3EEFF] dark:hover:bg-violet-950/50 text-[#6D28D9] dark:text-violet-200 text-xs font-bold transition inline-flex items-center gap-1.5"
                          >
                            <i className="fa-solid fa-download" />
                            <span>ดาวน์โหลด</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: รูปภาพ (Android Gallery Album) */}
          {activeTab === 'photos' && (
            <div className="space-y-3.5">
              {/* Album Header Bar */}
              <div className="rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 dark:text-white">
                  <i className="fa-solid fa-images text-[#6D28D9] dark:text-violet-300" />
                  <span>อัลบั้มภาพยานพาหนะ ({photos.length} รูป)</span>
                </div>

                <button
                  type="button"
                  onClick={handlePrintAllPhotos}
                  disabled={photos.length === 0 || isPrintingAlbum}
                  className="px-3.5 py-1.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i className={`fa-solid ${isPrintingAlbum ? 'fa-spinner fa-spin' : 'fa-print'}`} />
                  <span>พิมพ์ทุกรูป</span>
                </button>
              </div>

              {photos.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF]/60 dark:bg-[#251C42]/40 py-12 px-4 text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-lg">
                    <i className="fa-solid fa-camera" />
                  </div>
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    ยังไม่มีรูปภาพยานพาหนะ
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    สามารถเพิ่มรูปภาพหลายรูปได้ผ่านหน้าต่างแก้ไขข้อมูลยานพาหนะ
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                  {photos.map((url, idx) => (
                    <button
                      key={`${url}-${idx}`}
                      type="button"
                      onClick={() => setLightboxIndex(idx)}
                      aria-label={`เปิดดูรูปที่ ${idx + 1} จาก ${photos.length}`}
                      className="group relative aspect-square rounded-xl overflow-hidden border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42] focus:outline-none focus:ring-2 focus:ring-[#6D28D9] cursor-pointer"
                    >
                      <img
                        src={getDrivePhotoThumbUrl(url, 480)}
                        alt={`${profileTitle} รูปที่ ${idx + 1}`}
                        loading="lazy"
                        onError={(e) => {
                          const el = e.currentTarget;
                          const stage = el.dataset.fb || '0';
                          if (stage === '0') {
                            el.dataset.fb = '1';
                            const altUrl = getDrivePhotoDisplayUrl(url, 600);
                            if (altUrl && altUrl !== el.src) {
                              el.src = altUrl;
                              return;
                            }
                          }
                          if (stage !== '2') {
                            el.dataset.fb = '2';
                            if (url && el.src !== url) el.src = url;
                          }
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-slate-950/65 text-white text-[10px] font-extrabold backdrop-blur-xs">
                        {idx + 1}
                      </span>
                      <span className="absolute inset-0 bg-slate-950/0 group-hover:bg-slate-950/20 transition-colors flex items-center justify-center">
                        <span className="w-9 h-9 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <i className="fa-solid fa-magnifying-glass-plus text-sm" />
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ประวัติกิจกรรม */}
          {activeTab === 'activities' && (
            <div className="space-y-3">
              {/* Top Bar: Total Count + Print Activities Report */}
              <div className="rounded-2xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800 dark:text-white">
                  <i className="fa-solid fa-clock-rotate-left text-[#6D28D9] dark:text-violet-300" />
                  <span>ประวัติกิจกรรมทั้งหมด {activities.length.toLocaleString('th-TH')} รายการ</span>
                </div>

                <button
                  type="button"
                  onClick={handlePrintActivitiesReport}
                  disabled={loadingHistory || activities.length === 0 || isPrintingActivities}
                  className="px-3.5 py-1.5 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <i
                    className={`fa-solid ${isPrintingActivities ? 'fa-spinner fa-spin' : 'fa-print'}`}
                  />
                  <span>พิมพ์รายงานกิจกรรม</span>
                </button>
              </div>

              {loadingHistory ? (
                <div className="py-10 text-center text-xs text-slate-400 space-y-2">
                  <i className="fa-solid fa-spinner fa-spin text-base text-[#6D28D9]" />
                  <p>กำลังโหลดประวัติกิจกรรม...</p>
                </div>
              ) : activities.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF]/60 dark:bg-[#251C42]/40 py-10 px-4 text-center space-y-2">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-[#F3EEFF] dark:bg-violet-950/60 text-[#6D28D9] dark:text-violet-300 flex items-center justify-center text-lg">
                    <i className="fa-solid fa-clock-rotate-left" />
                  </div>
                  <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                    ยังไม่มีประวัติกิจกรรม
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    รายการต่อภาษี ซ่อมบำรุง และเปลี่ยนแปลงสถานะจะแสดงเป็นไทม์ไลน์ที่นี่
                  </p>
                </div>
              ) : (
                <>
                  <div className="relative pl-6 space-y-3 before:content-[''] before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-[#E4DCF5] dark:before:bg-[#3B2D66]">
                    {latestTwoActivities.map((act) => (
                      <ActivityTimelineCard key={act.id} activity={act} />
                    ))}
                  </div>

                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setAllActivitiesOpen(true)}
                      className="w-full py-2.5 px-4 rounded-xl border border-[#D8C7F7] dark:border-[#4C3985] bg-[#FAF8FF] dark:bg-[#251C42] hover:bg-[#F3EEFF] dark:hover:bg-violet-950/60 text-[#6D28D9] dark:text-violet-200 text-xs font-extrabold transition inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                    >
                      <i className="fa-solid fa-list-ul" />
                      <span>
                        ดูรายการกิจกรรมทั้งหมด ({activities.length.toLocaleString('th-TH')} รายการ)
                      </span>
                      <i className="fa-solid fa-arrow-up-right-from-square text-[10px]" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </ResponsiveModal>

      <VehicleActivitiesAllModal
        open={allActivitiesOpen}
        onClose={() => setAllActivitiesOpen(false)}
        vehicle={vehicle}
        activities={activities}
        onPrintReport={handlePrintActivitiesReport}
        isPrinting={isPrintingActivities}
      />

      {lightboxIndex !== null && photos.length > 0 && (
        <VehiclePhotoLightbox
          photos={photos}
          initialIndex={lightboxIndex}
          vehicleTitle={profileTitle}
          vehicleSubtitle={profileSubtitle || undefined}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}

function ResumeRowCell({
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
    <div className="px-3.5 py-2 min-w-0">
      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 leading-tight">
        {label}
      </p>
      <p
        className={`text-xs font-bold mt-0.5 break-words leading-snug ${
          danger ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-white'
        } ${mono ? 'font-mono' : ''}`}
      >
        {value || '-'}
      </p>
    </div>
  );
}

function ActivityTimelineCard({ activity }: { activity: VehicleActivityRow }) {
  const meta = getActivityMeta(activity.activity_type);
  const repairItems = Array.isArray(activity.repair_items) ? activity.repair_items : [];

  return (
    <article className="relative rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-white dark:bg-[#251C42]/60 p-3.5 text-xs space-y-2">
      {/* Timeline Dot */}
      <span
        className={`absolute -left-[25px] top-4 w-5 h-5 rounded-full flex items-center justify-center text-[10px] shadow-xs ring-2 ring-white dark:ring-[#1B1430] ${meta.dotClass}`}
      >
        <i className={`fa-solid ${meta.icon}`} />
      </span>

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${meta.badgeClass}`}>
              {activity.activity_label_th}
            </span>
            {activity.new_status && (
              <VehicleStatusBadge status={activity.new_status} />
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {activity.document_no ? `เลขที่เอกสาร: ${activity.document_no}` : 'ไม่ระบุเลขที่เอกสาร'}
            {activity.start_date ? ` · วันที่ดำเนินการ ${formatThaiDate(activity.start_date)}` : ''}
            {activity.expiry_date ? ` · สิ้นอายุใหม่ ${formatThaiDate(activity.expiry_date)}` : ''}
          </p>
        </div>

        <div className="text-right shrink-0 space-y-0.5">
          <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            {activity.recorded_by_name}
          </p>
          <p className="font-mono text-[10px] text-slate-400">
            {formatThaiDateTime(activity.recorded_at)}
          </p>
        </div>
      </div>

      {/* Optional Meta Badges: Location / Odometer / Repair Cost */}
      {(activity.location || activity.odometer_km != null || activity.repair_cost != null) && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {activity.location && (
            <span className="px-2 py-0.5 rounded-lg bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] text-slate-600 dark:text-slate-300">
              <i className="fa-solid fa-location-dot mr-1 text-[#6D28D9] dark:text-violet-300" />
              {activity.location}
            </span>
          )}
          {activity.odometer_km != null && (
            <span className="px-2 py-0.5 rounded-lg bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5] dark:border-[#3B2D66] text-slate-600 dark:text-slate-300 font-mono">
              <i className="fa-solid fa-gauge-high mr-1 text-[#6D28D9] dark:text-violet-300" />
              {Number(activity.odometer_km).toLocaleString('th-TH')} กม.
            </span>
          )}
          {activity.repair_cost != null && (
            <span className="px-2 py-0.5 rounded-lg bg-amber-500/12 text-amber-800 dark:text-amber-300 font-bold">
              <i className="fa-solid fa-baht-sign mr-1" />
              {Number(activity.repair_cost).toLocaleString('th-TH', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{' '}
              บาท
            </span>
          )}
        </div>
      )}

      {/* Repair Line Items */}
      {repairItems.length > 0 && (
        <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#1B1430] border border-[#E4DCF5]/80 dark:border-[#3B2D66] p-2.5 space-y-1">
          <p className="text-[10px] font-extrabold text-slate-500 dark:text-slate-400">
            รายการซ่อม ({repairItems.length} รายการ)
          </p>
          <ul className="space-y-1">
            {repairItems.map((item, idx) => (
              <li
                key={`${item.description}-${idx}`}
                className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-200"
              >
                <span className="truncate">
                  {idx + 1}. {item.description}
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

      {activity.details && (
        <p className="text-slate-600 dark:text-slate-300 whitespace-pre-wrap">{activity.details}</p>
      )}
      {activity.remarks && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 italic whitespace-pre-wrap">
          หมายเหตุ: {activity.remarks}
        </p>
      )}

      {activity.file_url && (
        <div className="pt-1">
          <a
            href={activity.file_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#6D28D9] dark:text-violet-300 hover:underline"
          >
            <i className="fa-solid fa-paperclip" />
            <span>{activity.file_name?.trim() || 'เปิดดูเอกสารแนบ'}</span>
          </a>
        </div>
      )}
    </article>
  );
}
