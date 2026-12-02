import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ResponsiveModal } from '@/components/common/ResponsiveModal';
import { vehicleService } from '@/services/vehicleService';
import { QUERY_KEYS } from '@/lib/queryClient';
import { formatThaiDate } from '@/lib/thaiDate';
import { useUiStore } from '@/stores/useUiStore';
import type {
  RepairLineItem,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';

interface RepairItemDraft {
  key: string;
  description: string;
  amount: string;
}

function createEmptyRepairItem(idx: number): RepairItemDraft {
  return {
    key: `edit-ri-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    description: '',
    amount: '',
  };
}

function formatBaht(amount: number): string {
  return amount.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export interface ActivityEditModalProps {
  activity: VehicleActivityRow | null;
  vehicle?: VehicleEnrichedRow | null;
  onClose: () => void;
}

export function ActivityEditModal({ activity, vehicle, onClose }: ActivityEditModalProps) {
  const qc = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);

  const [documentNo, setDocumentNo] = useState('');
  const [location, setLocation] = useState('');
  const [details, setDetails] = useState('');
  const [odometerKm, setOdometerKm] = useState('');
  const [repairItems, setRepairItems] = useState<RepairItemDraft[]>([]);
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isMaintenanceSend = activity?.activity_type === 'MAINTENANCE_SEND';
  const isMaintenanceComplete = activity?.activity_type === 'MAINTENANCE_COMPLETE';
  const isMaintenanceActivity = isMaintenanceSend || isMaintenanceComplete;
  const hasLegacyMaintenanceData = Boolean(
    isMaintenanceComplete &&
      activity &&
      (activity.odometer_km != null ||
        Boolean(activity.location?.trim()) ||
        (Array.isArray(activity.repair_items) && activity.repair_items.length > 0))
  );
  const showFullMaintenanceFields = isMaintenanceSend || hasLegacyMaintenanceData;

  useEffect(() => {
    if (!activity) return;
    setDocumentNo(activity.document_no || '');
    setLocation(activity.location || '');
    setDetails(activity.details || '');
    setOdometerKm(activity.odometer_km != null ? String(activity.odometer_km) : '');
    const initialItems: RepairItemDraft[] = Array.isArray(activity.repair_items)
      ? activity.repair_items.map((item, idx) => ({
          key: `edit-ri-${idx}-${item.description}`,
          description: item.description || '',
          amount: item.amount != null ? String(item.amount) : '',
        }))
      : [];
    setRepairItems(initialItems);
    setRemarks(activity.remarks || '');
    setError(null);
  }, [activity]);

  const repairItemsTotal = useMemo(() => {
    return repairItems.reduce((sum, item) => {
      const val = Number(item.amount);
      return Number.isFinite(val) && val > 0 ? sum + val : sum;
    }, 0);
  }, [repairItems]);

  if (!activity) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let parsedOdometer: number | null | undefined = undefined;
    let cleanedRepairItems: RepairLineItem[] | undefined = undefined;
    let computedRepairCost: number | null | undefined = undefined;
    let cleanedRemarks: string | null | undefined = undefined;

    if (showFullMaintenanceFields) {
      if (odometerKm.trim()) {
        const n = Number(odometerKm.trim());
        if (!Number.isInteger(n) || n < 0) {
          setError('เลขระยะทางเมื่อเข้าซ่อม (กม.) ต้องเป็นจำนวนเต็มที่ไม่ติดลบ');
          return;
        }
        parsedOdometer = n;
      } else {
        parsedOdometer = null;
      }

      const items: RepairLineItem[] = [];
      for (let i = 0; i < repairItems.length; i++) {
        const row = repairItems[i];
        const desc = row.description.trim();
        const rawAmt = row.amount.trim();
        if (!desc && !rawAmt) continue;
        const amt = rawAmt ? Number(rawAmt) : 0;
        if (!Number.isFinite(amt) || amt < 0) {
          setError(`รายการซ่อมแถวที่ ${i + 1}: ราคาต้องเป็นตัวเลขที่ไม่ติดลบ`);
          return;
        }
        if (!desc) {
          setError(`รายการซ่อมแถวที่ ${i + 1}: กรุณาระบุรายละเอียดรายการซ่อม`);
          return;
        }
        items.push({
          description: desc,
          amount: Math.round(amt * 100) / 100,
        });
      }

      cleanedRepairItems = items;
      computedRepairCost =
        items.length > 0
          ? Math.round(items.reduce((sum, it) => sum + it.amount, 0) * 100) / 100
          : null;
    } else if (isMaintenanceComplete) {
      parsedOdometer = null;
      cleanedRepairItems = [];
      computedRepairCost = null;
    }

    if (isMaintenanceActivity) {
      cleanedRemarks = remarks.trim() || null;
    }

    setSaving(true);
    try {
      await vehicleService.updateActivity(activity.id, {
        document_no: documentNo.trim() || null,
        location: !isMaintenanceComplete || hasLegacyMaintenanceData ? location.trim() || null : null,
        details: details.trim() || null,
        ...(isMaintenanceActivity
          ? {
              odometer_km: parsedOdometer,
              repair_items: cleanedRepairItems,
              repair_cost: computedRepairCost,
              remarks: cleanedRemarks,
            }
          : {}),
      });
      showToast('อัปเดตข้อมูลประวัติกิจกรรมเรียบร้อยแล้ว', 'success');
      await qc.invalidateQueries({ queryKey: QUERY_KEYS.activitiesAll });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถแก้ไขประวัติกิจกรรมได้');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveModal
      open={Boolean(activity)}
      onClose={onClose}
      title={`แก้ไขข้อมูลประวัติ (${activity.activity_code})`}
      subtitle={activity.activity_label_th}
      icon="fa-pen-to-square"
      size={showFullMaintenanceFields ? 'lg' : 'md'}
      preventBackdropClose={saving}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} className="bma-btn-outline">
            ยกเลิก
          </button>
          <button
            type="submit"
            form="activity-edit-form"
            disabled={saving}
            className="bma-btn-primary"
          >
            <i className={`fa-solid ${saving ? 'fa-spinner fa-spin' : 'fa-floppy-disk'}`} />
            <span>{saving ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}</span>
          </button>
        </>
      }
    >
      <form id="activity-edit-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
            {error}
          </div>
        )}

        <div className="rounded-xl bg-[#FAF8FF] dark:bg-[#251C42] border border-[#E4DCF5] dark:border-[#3B2D66] p-3 text-xs space-y-1">
          <p>
            <span className="text-slate-500">รายการ:</span>{' '}
            <strong className="text-slate-800 dark:text-white">{activity.activity_label_th}</strong>
          </p>
          <p>
            <span className="text-slate-500">ยานพาหนะ:</span>{' '}
            <strong className="text-slate-800 dark:text-white">
              {vehicle ? `[${vehicle.vehicle_type_name}] ${vehicle.vehicle_label}` : activity.vehicle_id}
            </strong>
          </p>
          {activity.activity_type === 'MAINTENANCE_COMPLETE' && activity.start_date && (
            <p>
              <span className="text-slate-500">วันที่ดำเนินการ (วันตรวจรับในแบบ 6):</span>{' '}
              <strong className="text-[#6D28D9] dark:text-violet-300">
                {formatThaiDate(activity.start_date)}
              </strong>
            </p>
          )}
        </div>

        <div className={showFullMaintenanceFields ? 'grid grid-cols-1 sm:grid-cols-2 gap-3.5' : 'space-y-4'}>
          <div>
            <label className="bma-label">
              {isMaintenanceComplete
                ? 'เลขที่เอกสาร / ใบเสร็จ / หนังสืออ้างอิง'
                : 'เลขที่เอกสาร / ใบอนุญาต / เล่มอ้างอิง'}
            </label>
            <input
              type="text"
              value={documentNo}
              onChange={(e) => setDocumentNo(e.target.value)}
              className="bma-input"
            />
          </div>

          {showFullMaintenanceFields && (
            <div>
              <label className="bma-label">เลขระยะทางเมื่อเข้าซ่อม (กม.)</label>
              <input
                type="number"
                min={0}
                step={1}
                value={odometerKm}
                onChange={(e) => setOdometerKm(e.target.value)}
                placeholder="เช่น 125400"
                className="bma-input"
              />
            </div>
          )}

          {(!isMaintenanceComplete || hasLegacyMaintenanceData) && (
            <div className={showFullMaintenanceFields ? 'sm:col-span-2' : ''}>
              <label className="bma-label">
                {showFullMaintenanceFields ? 'สถานที่ซ่อม' : 'สถานที่ (ถ้ามี)'}
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={showFullMaintenanceFields ? 'ระบุชื่ออู่ซ่อม ศูนย์บริการ หรือกองโรงงานช่างกล...' : undefined}
                className="bma-input"
              />
            </div>
          )}
        </div>

        {showFullMaintenanceFields && (
          <div className="rounded-2xl border border-[#E4DCF5] dark:border-[#3B2D66] bg-[#FAF8FF] dark:bg-[#251C42]/60 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#6D28D9] dark:text-violet-300 flex items-center gap-2">
                <i className="fa-solid fa-wrench" />
                {isMaintenanceComplete
                  ? 'รายการซ่อม + ราคา (ข้อมูลเดิม)'
                  : 'รายการซ่อม + ราคา (สามารถกดเพิ่มได้หลายรายการ)'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setRepairItems((prev) => [...prev, createEmptyRepairItem(prev.length)])
                }
                className="bma-btn-outline text-xs py-1 px-2.5 border-violet-400/50 text-[#6D28D9] dark:text-violet-300"
              >
                <i className="fa-solid fa-plus" />
                <span>เพิ่มรายการซ่อม</span>
              </button>
            </div>

            {repairItems.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-2.5 rounded-xl border border-dashed border-[#D8C7F7] dark:border-[#4C3985]">
                ยังไม่มีรายการซ่อม — กดปุ่ม &ldquo;+ เพิ่มรายการซ่อม&rdquo; เพื่อบันทึกรายการและราคาสำหรับแบบ 6
              </p>
            ) : (
              <div className="space-y-2">
                {repairItems.map((item, idx) => (
                  <div
                    key={item.key}
                    className="grid grid-cols-1 sm:grid-cols-[1fr_150px_auto] gap-2 items-center"
                  >
                    <input
                      type="text"
                      aria-label={`รายการซ่อมแถวที่ ${idx + 1}`}
                      value={item.description}
                      onChange={(e) =>
                        setRepairItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, description: e.target.value } : row
                          )
                        )
                      }
                      placeholder={`รายการซ่อมที่ ${idx + 1}`}
                      className="bma-input text-xs"
                    />
                    <input
                      type="number"
                      aria-label={`ราคาแถวที่ ${idx + 1} (บาท)`}
                      min={0}
                      step="0.01"
                      value={item.amount}
                      onChange={(e) =>
                        setRepairItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, amount: e.target.value } : row
                          )
                        )
                      }
                      placeholder="ราคา (บาท)"
                      className="bma-input text-xs text-right"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setRepairItems((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`ลบรายการซ่อมแถวที่ ${idx + 1}`}
                      className="w-8 h-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center text-xs justify-self-end"
                    >
                      <i className="fa-solid fa-trash-can" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-[#E4DCF5] dark:border-[#3B2D66] flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-600 dark:text-slate-300">
                ยอดรวมค่าซ่อม ({repairItems.filter((r) => r.description.trim() || r.amount.trim()).length} รายการ)
              </span>
              <span className="font-extrabold text-[#6D28D9] dark:text-violet-300">
                รวมเป็นเงิน {formatBaht(repairItemsTotal)} บาท
              </span>
            </div>
          </div>
        )}

        {isMaintenanceActivity && (
          <div>
            <label className="bma-label">หมายเหตุ (สำหรับแบบ 6 - ทางเลือก)</label>
            <input
              type="text"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="เช่น ซ่อมตามรอบระยะทาง / เปลี่ยนอะไหล่แท้..."
              className="bma-input"
            />
          </div>
        )}

        <div>
          <label className="bma-label">รายละเอียดเพิ่มเติม</label>
          <textarea
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            rows={3}
            className="bma-input"
          />
        </div>
      </form>
    </ResponsiveModal>
  );
}
