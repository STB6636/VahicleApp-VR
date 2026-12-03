import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { vehicleService } from '@/services/vehicleService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { resolveVehicleAssetCategory } from '@/lib/reportUtils';
import { getTodayBeFileTag } from '@/lib/thaiDate';
import { useUiStore } from '@/stores/useUiStore';
import type { VehicleEnrichedRow, VehicleUsageType } from '@/types/vehicle.types';
import { VehiclePrintShell } from '@/features/vehicle-print/VehiclePrintShell';
import {
  consumePrintJobPayload,
  type Form12PrintPayload,
} from '@/features/vehicle-print/vehiclePrintNavigation';
import {
  buildForm12HeaderOrgText,
  renderForm12Pages,
} from '@/features/vehicle-print/form12CanvasRenderer';

function parseUsageType(raw: string | null): VehicleUsageType {
  return raw?.toUpperCase() === 'POSITION' ? 'POSITION' : 'CENTRAL';
}

export function PrintForm12Page() {
  const [searchParams] = useSearchParams();
  const jobId = searchParams.get('job');
  const urlType = parseUsageType(searchParams.get('type'));
  const showToast = useUiStore((s) => s.showToast);

  const { settings } = useAppSettings(true);

  const jobPayload = useMemo(
    () => consumePrintJobPayload<Form12PrintPayload>(jobId),
    [jobId]
  );

  const [usageType, setUsageType] = useState<VehicleUsageType>(
    () => jobPayload?.usageType ?? urlType
  );
  const [useThaiNumerals, setUseThaiNumerals] = useState(true);
  const [headerOrgText, setHeaderOrgText] = useState(
    () =>
      jobPayload?.headerOrgText?.trim() ||
      buildForm12HeaderOrgText({
        departmentName: jobPayload?.departmentName,
        reportHeaderSub: settings.reportHeaderSub,
        reportHeaderOrg: settings.reportHeaderOrg,
      })
  );
  const [rendering, setRendering] = useState(false);
  const [pageDataUrls, setPageDataUrls] = useState<string[]>([]);
  const renderSeqRef = useRef(0);
  const userEditedHeaderRef = useRef(false);

  // Fallback to live vehicles if opened directly, refreshed, or when user switches form type in Options
  const needsLiveVehicles = !jobPayload || usageType !== jobPayload.usageType;
  const {
    data: liveVehicles,
    isLoading: loadingLive,
    error: liveError,
  } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
    enabled: needsLiveVehicles,
  });

  useEffect(() => {
    if (!jobPayload?.headerOrgText?.trim() && !userEditedHeaderRef.current) {
      setHeaderOrgText(
        buildForm12HeaderOrgText({
          departmentName: jobPayload?.departmentName,
          reportHeaderSub: settings.reportHeaderSub,
          reportHeaderOrg: settings.reportHeaderOrg,
        })
      );
    }
  }, [
    jobPayload?.headerOrgText,
    jobPayload?.departmentName,
    settings.reportHeaderSub,
    settings.reportHeaderOrg,
  ]);

  const effectiveVehicles = useMemo<VehicleEnrichedRow[] | null>(() => {
    if (jobPayload && usageType === jobPayload.usageType) {
      return jobPayload.vehicles;
    }
    if (!liveVehicles) return null;
    return liveVehicles.filter((v) => {
      if (resolveVehicleAssetCategory(v) !== 'CAR') return false;
      const vUsage: VehicleUsageType = v.vehicle_usage_type || 'CENTRAL';
      return vUsage === usageType;
    });
  }, [jobPayload, usageType, liveVehicles]);

  const formTitle =
    usageType === 'POSITION'
      ? 'แบบ ๑ — ทะเบียนรถประเภทรถประจำตำแหน่ง'
      : 'แบบ ๒ — ทะเบียนรถประเภทส่วนกลาง/รถรับรอง';

  useEffect(() => {
    document.title = formTitle;
  }, [formTitle]);

  useEffect(() => {
    if (!effectiveVehicles) return;
    const seq = ++renderSeqRef.current;
    setRendering(true);

    const run = async () => {
      try {
        const urls = await renderForm12Pages({
          usageType,
          vehicles: effectiveVehicles,
          headerOrgText,
          useThaiNumerals,
        });
        if (renderSeqRef.current !== seq) return;
        setPageDataUrls(urls);
      } catch (err) {
        if (renderSeqRef.current === seq) {
          showToast(
            err instanceof Error ? err.message : 'ไม่สามารถสร้างภาพแบบฟอร์ม แบบ 1 , 2 ได้',
            'error'
          );
        }
      } finally {
        if (renderSeqRef.current === seq) setRendering(false);
      }
    };

    void run();
  }, [effectiveVehicles, usageType, headerOrgText, useThaiNumerals, showToast]);

  const optionsSlot = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="inline-flex items-center rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-1 gap-1">
          <button
            type="button"
            onClick={() => setUsageType('POSITION')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
              usageType === 'POSITION'
                ? 'bg-[#6D28D9] text-white'
                : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70'
            }`}
          >
            แบบ ๑ (รถประจำตำแหน่ง)
          </button>
          <button
            type="button"
            onClick={() => setUsageType('CENTRAL')}
            className={`px-3 py-1 rounded-lg text-xs font-bold transition ${
              usageType === 'CENTRAL'
                ? 'bg-[#6D28D9] text-white'
                : 'text-slate-600 dark:text-violet-200 hover:bg-violet-100/70'
            }`}
          >
            แบบ ๒ (ส่วนกลาง/รถรับรอง)
          </button>
        </div>

        <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
          <input
            type="checkbox"
            checked={useThaiNumerals}
            onChange={(e) => setUseThaiNumerals(e.target.checked)}
          />
          <span>ใช้ตัวเลขไทย (๑ ๒ ๓) ทั้งฉบับ</span>
        </label>
      </div>

      <div className="max-w-xl">
        <label className="bma-label">ทะเบียนรถของ (ชื่อหน่วยงานบนหัวแบบฟอร์ม)</label>
        <input
          type="text"
          value={headerOrgText}
          onChange={(e) => {
            userEditedHeaderRef.current = true;
            setHeaderOrgText(e.target.value);
          }}
          placeholder="เช่น ฝ่ายบริหารงานทั่วไป สำนักงานตรวจและบังคับการ สำนักเทศกิจ กรุงเทพมหานคร"
          className="bma-input text-xs"
        />
      </div>
    </div>
  );

  return (
    <VehiclePrintShell
      title={formTitle}
      subtitle={`A4 แนวนอน 300 DPI · ${effectiveVehicles?.length.toLocaleString() ?? 0} คัน`}
      orientation="landscape"
      pageDataUrls={pageDataUrls}
      fileBaseName={`${usageType === 'POSITION' ? 'แบบ1_รถประจำตำแหน่ง' : 'แบบ2_รถส่วนกลาง'}_${getTodayBeFileTag()}`}
      rendering={rendering}
      loading={needsLiveVehicles && loadingLive}
      loadingText="กำลังโหลดข้อมูลทะเบียนรถราชการสำหรับสร้างแบบฟอร์ม..."
      error={liveError instanceof Error ? liveError.message : null}
      optionsSlot={optionsSlot}
      fallbackRoute="/vehicles"
    />
  );
}

export default PrintForm12Page;
