import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { vehicleService } from '@/services/vehicleService';
import { useAppSettings } from '@/hooks/useAppSettings';
import { QUERY_KEYS } from '@/lib/queryClient';
import { getTodayBeFileTag, getTodayIsoBangkok } from '@/lib/thaiDate';
import { formatCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import { useAuthStore } from '@/stores/useAuthStore';
import { useUiStore } from '@/stores/useUiStore';
import { VehiclePrintShell } from '@/features/vehicle-print/VehiclePrintShell';
import {
  consumePrintJobPayload,
  type VehiclesRegistryPrintPayload,
} from '@/features/vehicle-print/vehiclePrintNavigation';
import { renderRegistryPages } from '@/features/vehicle-print/registryCanvasRenderer';

export function PrintVehiclesRegistryPage() {
  const [searchParams] = useSearchParams();
  const jobId = searchParams.get('job');
  const showToast = useUiStore((s) => s.showToast);

  const user = useAuthStore((s) => s.user);
  const personnel = useAuthStore((s) => s.personnel);
  const { settings } = useAppSettings(true);

  const jobPayload = useMemo(
    () => consumePrintJobPayload<VehiclesRegistryPrintPayload>(jobId),
    [jobId]
  );

  // Fallback to live data if opened directly or refreshed after job expired
  const {
    data: liveVehicles,
    isLoading: loadingLive,
    error: liveError,
  } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
    enabled: !jobPayload,
  });

  const [useThaiNumerals, setUseThaiNumerals] = useState(false);
  const [reportHeaderOrg, setReportHeaderOrg] = useState(
    () => jobPayload?.reportHeaderOrg || settings.reportHeaderOrg
  );
  const [reportHeaderSub, setReportHeaderSub] = useState(
    () => (jobPayload ? jobPayload.reportHeaderSub : settings.reportHeaderSub)
  );
  const [rendering, setRendering] = useState(false);
  const [pageDataUrls, setPageDataUrls] = useState<string[]>([]);
  const renderSeqRef = useRef(0);
  const userEditedSubRef = useRef(false);

  useEffect(() => {
    if (!jobPayload) {
      setReportHeaderOrg((prev) => prev || settings.reportHeaderOrg);
      if (!userEditedSubRef.current) {
        setReportHeaderSub(settings.reportHeaderSub);
      }
    }
  }, [jobPayload, settings.reportHeaderOrg, settings.reportHeaderSub]);

  const effectivePayload = useMemo<VehiclesRegistryPrintPayload | null>(() => {
    if (jobPayload) return jobPayload;
    if (!liveVehicles) return null;
    return {
      vehicles: liveVehicles,
      reportHeaderOrg: settings.reportHeaderOrg,
      reportHeaderSub: settings.reportHeaderSub,
      departmentLabel: 'ทุกส่วนราชการ',
      preparedByName: personnel?.full_name || user?.username || 'ผู้ใช้งาน',
      preparedByPosition: formatCaretakerPositionLevel(personnel),
      printedAtIso: getTodayIsoBangkok(),
    };
  }, [jobPayload, liveVehicles, settings, personnel, user]);

  useEffect(() => {
    document.title = 'พิมพ์รายงานสรุปทะเบียนยานพาหนะและทรัพย์สิน';
  }, []);

  useEffect(() => {
    if (!effectivePayload) return;
    const seq = ++renderSeqRef.current;
    setRendering(true);

    const run = async () => {
      try {
        const urls = await renderRegistryPages(effectivePayload, {
          useThaiNumerals,
          reportHeaderOrg,
          reportHeaderSub,
        });
        if (renderSeqRef.current !== seq) return;
        setPageDataUrls(urls);
      } catch (err) {
        if (renderSeqRef.current === seq) {
          showToast(
            err instanceof Error ? err.message : 'ไม่สามารถสร้างภาพรายงานได้',
            'error'
          );
        }
      } finally {
        if (renderSeqRef.current === seq) setRendering(false);
      }
    };

    void run();
  }, [effectivePayload, useThaiNumerals, reportHeaderOrg, reportHeaderSub, showToast]);

  const optionsSlot = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
          <input
            type="checkbox"
            checked={useThaiNumerals}
            onChange={(e) => setUseThaiNumerals(e.target.checked)}
          />
          <span>ใช้ตัวเลขไทย (๑ ๒ ๓) ทั้งฉบับ</span>
        </label>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="bma-label">หัวเอกสาร (หน่วยงานหลัก)</label>
          <input
            type="text"
            value={reportHeaderOrg}
            onChange={(e) => setReportHeaderOrg(e.target.value)}
            className="bma-input text-xs"
          />
        </div>
        <div>
          <label className="bma-label">หัวเอกสารรอง (สำนัก / ส่วนราชการ)</label>
          <input
            type="text"
            value={reportHeaderSub}
            onChange={(e) => {
              userEditedSubRef.current = true;
              setReportHeaderSub(e.target.value);
            }}
            className="bma-input text-xs"
          />
        </div>
      </div>
    </div>
  );

  return (
    <VehiclePrintShell
      title="รายงานสรุปทะเบียนยานพาหนะและทรัพย์สินราชการ"
      subtitle={`A4 แนวตั้ง 300 DPI · ${effectivePayload?.vehicles.length.toLocaleString() ?? 0} รายการ`}
      orientation="portrait"
      pageDataUrls={pageDataUrls}
      fileBaseName={`รายงานทะเบียนยานพาหนะ_${getTodayBeFileTag()}`}
      rendering={rendering}
      loading={!jobPayload && loadingLive}
      loadingText="กำลังโหลดข้อมูลทะเบียนยานพาหนะและทรัพย์สิน..."
      error={liveError instanceof Error ? liveError.message : null}
      optionsSlot={optionsSlot}
      fallbackRoute="/vehicles"
    />
  );
}

export default PrintVehiclesRegistryPage;
