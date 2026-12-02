import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { vehicleService } from '@/services/vehicleService';
import { QUERY_KEYS } from '@/lib/queryClient';
import { getTodayBeFileTag } from '@/lib/thaiDate';
import { useUiStore } from '@/stores/useUiStore';
import { VehiclePrintShell } from '@/features/vehicle-print/VehiclePrintShell';
import {
  consumePrintJobPayload,
  type Form6PrintPayload,
} from '@/features/vehicle-print/vehiclePrintNavigation';
import { renderForm6Pages } from '@/features/vehicle-print/form6CanvasRenderer';

export function PrintForm6Page() {
  const { vehicleId } = useParams<{ vehicleId: string }>();
  const [searchParams] = useSearchParams();
  const jobId = searchParams.get('job');
  const showToast = useUiStore((s) => s.showToast);

  const jobPayload = useMemo(
    () => consumePrintJobPayload<Form6PrintPayload>(jobId),
    [jobId]
  );

  // Fallback to live queries when opened directly or refreshed
  const {
    data: liveVehicles,
    isLoading: loadingVehicles,
    error: vehiclesError,
  } = useQuery({
    queryKey: QUERY_KEYS.vehicles,
    queryFn: vehicleService.listVehicles,
    enabled: !jobPayload?.vehicle && Boolean(vehicleId),
  });

  const {
    data: liveActivities,
    isLoading: loadingActivities,
    error: activitiesError,
  } = useQuery({
    queryKey: QUERY_KEYS.maintenanceActivities(vehicleId),
    queryFn: () => vehicleService.listMaintenanceActivities(vehicleId),
    enabled: !jobPayload?.activities && Boolean(vehicleId),
  });

  const vehicle = useMemo(() => {
    if (jobPayload?.vehicle) return jobPayload.vehicle;
    if (!liveVehicles || !vehicleId) return null;
    return liveVehicles.find((v) => v.id === vehicleId) ?? null;
  }, [jobPayload?.vehicle, liveVehicles, vehicleId]);

  const activities = useMemo(() => {
    if (jobPayload?.activities) return jobPayload.activities;
    return liveActivities ?? null;
  }, [jobPayload?.activities, liveActivities]);

  const [useThaiNumerals, setUseThaiNumerals] = useState(true);
  const [vehicleNameOverride, setVehicleNameOverride] = useState('');
  const [licensePlateOverride, setLicensePlateOverride] = useState('');
  const [rendering, setRendering] = useState(false);
  const [pageDataUrls, setPageDataUrls] = useState<string[]>([]);
  const renderSeqRef = useRef(0);

  const plateSummary = vehicle
    ? [vehicle.license_plate, vehicle.province].filter(Boolean).join(' ') || vehicle.vehicle_label
    : '';

  useEffect(() => {
    document.title = plateSummary
      ? `แบบ ๖ — รายละเอียดการซ่อมบำรุง (${plateSummary})`
      : 'แบบ ๖ — รายละเอียดการซ่อมบำรุง';
  }, [plateSummary]);

  useEffect(() => {
    if (!vehicle || !activities) return;
    const seq = ++renderSeqRef.current;
    setRendering(true);

    const run = async () => {
      try {
        const urls = await renderForm6Pages({
          vehicle,
          activities,
          useThaiNumerals,
          vehicleNameOverride: vehicleNameOverride || undefined,
          licensePlateOverride: licensePlateOverride || undefined,
        });
        if (renderSeqRef.current !== seq) return;
        setPageDataUrls(urls);
      } catch (err) {
        if (renderSeqRef.current === seq) {
          showToast(
            err instanceof Error ? err.message : 'ไม่สามารถสร้างภาพแบบฟอร์ม แบบ ๖ ได้',
            'error'
          );
        }
      } finally {
        if (renderSeqRef.current === seq) setRendering(false);
      }
    };

    void run();
  }, [vehicle, activities, useThaiNumerals, vehicleNameOverride, licensePlateOverride, showToast]);

  const isLoading = !jobPayload && (loadingVehicles || loadingActivities);
  const loadError =
    vehiclesError instanceof Error
      ? vehiclesError.message
      : activitiesError instanceof Error
        ? activitiesError.message
        : !isLoading && !vehicle
          ? 'ไม่พบข้อมูลยานพาหนะสำหรับสร้างแบบฟอร์ม แบบ ๖'
          : null;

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
          <label className="bma-label">ชื่อรถ (เว้นว่างเพื่อใช้ค่าจากทะเบียน)</label>
          <input
            type="text"
            value={vehicleNameOverride}
            onChange={(e) => setVehicleNameOverride(e.target.value)}
            placeholder={
              vehicle ? [vehicle.brand, vehicle.model].filter(Boolean).join(' ') || vehicle.vehicle_type_name : ''
            }
            className="bma-input text-xs"
          />
        </div>
        <div>
          <label className="bma-label">หมายเลขทะเบียน (เว้นว่างเพื่อใช้ค่าจากทะเบียน)</label>
          <input
            type="text"
            value={licensePlateOverride}
            onChange={(e) => setLicensePlateOverride(e.target.value)}
            placeholder={plateSummary}
            className="bma-input text-xs"
          />
        </div>
      </div>
    </div>
  );

  return (
    <VehiclePrintShell
      title={plateSummary ? `แบบ ๖ — รายละเอียดการซ่อมบำรุง (${plateSummary})` : 'แบบ ๖ — รายละเอียดการซ่อมบำรุง'}
      subtitle="A4 แนวตั้ง 300 DPI · ประวัติการซ่อมบำรุงรายคัน"
      orientation="portrait"
      pageDataUrls={pageDataUrls}
      fileBaseName={`แบบ6_ซ่อมบำรุง_${plateSummary || vehicleId || 'vehicle'}_${getTodayBeFileTag()}`}
      rendering={rendering}
      loading={isLoading}
      loadingText="กำลังโหลดประวัติการซ่อมบำรุงของยานพาหนะ..."
      error={loadError}
      optionsSlot={optionsSlot}
      fallbackRoute="/vehicles"
    />
  );
}

export default PrintForm6Page;
