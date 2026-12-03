import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import { formatThaiDate, formatThaiDateTime } from '@/lib/thaiDate';
import { formatConsolidatedOrg } from '@/lib/vehicleFormUtils';
import { VEHICLE_STATUS_MAP } from '@/lib/vehicleStatus';
import type { VehicleActivityRow, VehicleEnrichedRow } from '@/types/vehicle.types';

export interface PrintVehicleActivitiesReportOptions {
  vehicle: VehicleEnrichedRow;
  activities: VehicleActivityRow[];
  reportHeaderOrg?: string;
  reportHeaderSub?: string;
}

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBaht(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function resolveVehicleIdentity(vehicle: VehicleEnrichedRow): {
  labelTitle: string;
  labelValue: string;
} {
  const isVessel = vehicle.asset_category === 'VESSEL' || vehicle.is_vessel;
  const isOther = vehicle.asset_category === 'OTHER';

  if (isVessel) {
    const vesselText = [
      vehicle.vessel_name?.trim(),
      vehicle.vessel_license_no?.trim() ? `(ใบอนุญาต ${vehicle.vessel_license_no.trim()})` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      labelTitle: 'ชื่อเรือ',
      labelValue: vesselText || vehicle.vehicle_label?.trim() || '-',
    };
  }

  if (isOther) {
    const otherText = [
      vehicle.asset_name?.trim(),
      vehicle.license_no?.trim() ? `(ใบอนุญาต ${vehicle.license_no.trim()})` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      labelTitle: 'ชื่อทรัพย์สิน',
      labelValue: otherText || vehicle.vehicle_label?.trim() || '-',
    };
  }

  const plateProvince = [vehicle.license_plate?.trim(), vehicle.province?.trim()]
    .filter(Boolean)
    .join(' ');
  const brandModel = [vehicle.brand?.trim(), vehicle.model?.trim()].filter(Boolean).join(' ');
  const combined = [plateProvince, brandModel ? `(${brandModel})` : ''].filter(Boolean).join(' ');

  return {
    labelTitle: 'หมายเลขทะเบียน',
    labelValue: combined || vehicle.vehicle_label?.trim() || '-',
  };
}

function buildDetailCellHtml(activity: VehicleActivityRow): string {
  const parts: string[] = [];

  if (activity.details?.trim()) {
    parts.push(`<div class="detail-main">${escapeHtml(activity.details.trim()).replace(/\r?\n/g, '<br />')}</div>`);
  }

  const metaBits: string[] = [];
  if (activity.location?.trim()) {
    metaBits.push(`สถานที่: ${escapeHtml(activity.location.trim())}`);
  }
  if (activity.odometer_km != null && Number.isFinite(Number(activity.odometer_km))) {
    metaBits.push(`เลขไมล์: ${escapeHtml(Number(activity.odometer_km).toLocaleString('th-TH'))} กม.`);
  }
  if (activity.expiry_date) {
    const expStr = formatThaiDate(activity.expiry_date, 'short');
    if (expStr) {
      metaBits.push(`สิ้นอายุใหม่: ${escapeHtml(expStr)}`);
    }
  }
  if (metaBits.length > 0) {
    parts.push(`<div class="detail-meta">${metaBits.join(' &middot; ')}</div>`);
  }

  const repairItems = Array.isArray(activity.repair_items) ? activity.repair_items : [];
  if (repairItems.length > 0) {
    const itemsHtml = repairItems
      .map((item, idx) => {
        const desc = escapeHtml(item.description?.trim() || '-');
        const amt = formatBaht(Number(item.amount || 0));
        return `<li><span>${idx + 1}. ${desc}</span><span class="item-amt">${escapeHtml(amt)} บ.</span></li>`;
      })
      .join('');
    parts.push(`<ul class="repair-list">${itemsHtml}</ul>`);
  }

  if (activity.remarks?.trim()) {
    parts.push(
      `<div class="detail-remarks">หมายเหตุ: ${escapeHtml(activity.remarks.trim()).replace(/\r?\n/g, '<br />')}</div>`
    );
  }

  return parts.length > 0 ? parts.join('') : '<span class="muted">-</span>';
}

export function buildVehicleActivitiesReportHtml({
  vehicle,
  activities,
  reportHeaderOrg,
  reportHeaderSub,
}: PrintVehicleActivitiesReportOptions): string {
  const orgHeader = reportHeaderOrg?.trim() || 'สำนักเทศกิจ กรุงเทพมหานคร';
  const subHeader = reportHeaderSub?.trim() || '';
  const printedAt = formatThaiDateTime(new Date(), { style: 'long' });

  const identity = resolveVehicleIdentity(vehicle);
  const orgText = formatConsolidatedOrg(vehicle);
  const caretakerPosLevel = formatVehicleCaretakerPositionLevel(vehicle);
  const caretakerText = vehicle.caretaker_name?.trim()
    ? caretakerPosLevel
      ? `${vehicle.caretaker_name.trim()} (${caretakerPosLevel})`
      : vehicle.caretaker_name.trim()
    : '-';
  const statusCode = vehicle.computed_status_code || vehicle.status_code;
  const statusLabel = VEHICLE_STATUS_MAP[statusCode]?.labelTh || statusCode;
  const expiryText = formatThaiDate(vehicle.current_expiry_date, 'long') || '-';

  const totalRepairCost = activities.reduce((sum, act) => {
    const cost = act.repair_cost != null ? Number(act.repair_cost) : 0;
    return Number.isFinite(cost) ? sum + cost : sum;
  }, 0);

  const rowsHtml =
    activities.length === 0
      ? `<tr><td colspan="8" class="empty-row">ยังไม่มีประวัติกิจกรรมยานพาหนะ</td></tr>`
      : activities
          .map((act, idx) => {
            const actionDate =
              formatThaiDate(act.start_date, 'short') ||
              formatThaiDate(act.recorded_at, 'short') ||
              '-';
            const docNo = act.document_no?.trim() || '-';
            const hasCost =
              act.repair_cost != null &&
              String(act.repair_cost).trim() !== '' &&
              Number.isFinite(Number(act.repair_cost));
            const costText = hasCost ? formatBaht(Number(act.repair_cost)) : '-';
            const newStatusText = act.new_status
              ? VEHICLE_STATUS_MAP[act.new_status]?.labelTh || act.new_status
              : '-';
            const recordedAtText = formatThaiDateTime(act.recorded_at);

            return `
              <tr>
                <td class="col-seq">${idx + 1}</td>
                <td class="col-date">${escapeHtml(actionDate)}</td>
                <td class="col-type">${escapeHtml(act.activity_label_th || act.activity_type)}</td>
                <td class="col-doc">${escapeHtml(docNo)}</td>
                <td class="col-detail">${buildDetailCellHtml(act)}</td>
                <td class="col-cost">${escapeHtml(costText)}</td>
                <td class="col-status">${escapeHtml(newStatusText)}</td>
                <td class="col-recorder">
                  <div>${escapeHtml(act.recorded_by_name || '-')}</div>
                  ${recordedAtText ? `<div class="rec-time">${escapeHtml(recordedAtText)}</div>` : ''}
                </td>
              </tr>
            `;
          })
          .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>รายงานประวัติกิจกรรมยานพาหนะ - ${escapeHtml(identity.labelValue)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: A4 portrait;
      margin: 14mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      font-family: 'Sarabun', 'TH Sarabun New', 'Tahoma', sans-serif;
      font-size: 10.5pt;
      line-height: 1.4;
      color: #1e293b;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .report-header {
      text-align: center;
      padding-bottom: 3.5mm;
      border-bottom: 1.5pt solid #5b21b6;
      margin-bottom: 4mm;
    }
    .org-main {
      font-size: 13pt;
      font-weight: 700;
      color: #1e1b4b;
    }
    .org-sub {
      font-size: 10.5pt;
      font-weight: 600;
      color: #475569;
    }
    .report-title {
      margin-top: 1.5mm;
      font-size: 14pt;
      font-weight: 700;
      color: #5b21b6;
    }
    .print-date {
      margin-top: 1mm;
      font-size: 9pt;
      color: #64748b;
    }
    .resume-box {
      border: 0.75pt solid #cbd5e1;
      border-radius: 2.5mm;
      background: #faf8ff;
      padding: 3mm 4mm;
      margin-bottom: 4.5mm;
    }
    .resume-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1.5mm 6mm;
      font-size: 10pt;
    }
    .resume-row {
      display: flex;
      gap: 2mm;
      min-width: 0;
    }
    .resume-row.full {
      grid-column: 1 / -1;
    }
    .resume-label {
      font-weight: 700;
      color: #475569;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .resume-val {
      color: #0f172a;
      word-break: break-word;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9.2pt;
    }
    thead {
      display: table-header-group;
    }
    tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    th {
      background: #ede9fe;
      color: #3b0764;
      font-weight: 700;
      text-align: left;
      padding: 2.2mm 2mm;
      border: 0.6pt solid #c4b5fd;
      vertical-align: middle;
    }
    td {
      padding: 2mm;
      border: 0.6pt solid #cbd5e1;
      vertical-align: top;
      word-break: break-word;
    }
    tbody tr:nth-child(even) td {
      background: #f8fafc;
    }
    .col-seq {
      width: 6%;
      text-align: center;
      font-weight: 600;
    }
    .col-date {
      width: 11%;
      white-space: nowrap;
    }
    .col-type {
      width: 14%;
      font-weight: 600;
      color: #312e81;
    }
    .col-doc {
      width: 11%;
    }
    .col-detail {
      width: 28%;
    }
    .col-cost {
      width: 10%;
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    .col-status {
      width: 9%;
      text-align: center;
    }
    .col-recorder {
      width: 11%;
    }
    .detail-main {
      color: #0f172a;
      margin-bottom: 0.8mm;
    }
    .detail-meta {
      font-size: 8.5pt;
      color: #475569;
      margin-bottom: 0.8mm;
    }
    .repair-list {
      list-style: none;
      margin: 0.8mm 0;
      padding: 1mm 1.5mm;
      background: #ffffff;
      border: 0.5pt solid #e2e8f0;
      border-radius: 1.5mm;
      font-size: 8.5pt;
    }
    .repair-list li {
      display: flex;
      justify-content: space-between;
      gap: 2mm;
    }
    .item-amt {
      white-space: nowrap;
      font-weight: 600;
    }
    .detail-remarks {
      font-size: 8.5pt;
      color: #64748b;
      font-style: italic;
      margin-top: 0.5mm;
    }
    .rec-time {
      font-size: 8pt;
      color: #64748b;
      margin-top: 0.5mm;
    }
    .muted {
      color: #94a3b8;
    }
    .empty-row {
      text-align: center;
      padding: 8mm;
      color: #64748b;
    }
    .summary-footer {
      margin-top: 4mm;
      padding: 2.8mm 4mm;
      border: 0.75pt solid #c4b5fd;
      border-radius: 2mm;
      background: #faf8ff;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6mm;
      font-size: 10pt;
      font-weight: 700;
      color: #1e1b4b;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .summary-cost {
      color: #5b21b6;
    }
  </style>
</head>
<body>
  <header class="report-header">
    <div class="org-main">${escapeHtml(orgHeader)}</div>
    ${subHeader ? `<div class="org-sub">${escapeHtml(subHeader)}</div>` : ''}
    <h1 class="report-title">รายงานประวัติกิจกรรมยานพาหนะ</h1>
    <div class="print-date">พิมพ์เมื่อ: ${escapeHtml(printedAt)}</div>
  </header>

  <section class="resume-box">
    <div class="resume-grid">
      <div class="resume-row">
        <span class="resume-label">${escapeHtml(identity.labelTitle)}:</span>
        <span class="resume-val"><strong>${escapeHtml(identity.labelValue)}</strong></span>
      </div>
      <div class="resume-row">
        <span class="resume-label">ประเภท:</span>
        <span class="resume-val">${escapeHtml(vehicle.vehicle_type_name || '-')}</span>
      </div>
      <div class="resume-row full">
        <span class="resume-label">สังกัด:</span>
        <span class="resume-val">${escapeHtml(orgText)}</span>
      </div>
      <div class="resume-row">
        <span class="resume-label">ผู้ดูแล:</span>
        <span class="resume-val">${escapeHtml(caretakerText)}</span>
      </div>
      <div class="resume-row">
        <span class="resume-label">สถานะปัจจุบัน:</span>
        <span class="resume-val"><strong>${escapeHtml(statusLabel)}</strong> (สิ้นอายุ ${escapeHtml(expiryText)})</span>
      </div>
    </div>
  </section>

  <table>
    <thead>
      <tr>
        <th class="col-seq">ลำดับ</th>
        <th class="col-date">วันที่ดำเนินการ</th>
        <th class="col-type">ประเภทกิจกรรม</th>
        <th class="col-doc">เลขที่เอกสาร</th>
        <th class="col-detail">รายละเอียด / สถานที่ / เลขไมล์ / รายการซ่อม</th>
        <th class="col-cost">ค่าซ่อม (บาท)</th>
        <th class="col-status">สถานะใหม่</th>
        <th class="col-recorder">ผู้บันทึก</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <footer class="summary-footer">
    <span>รวมประวัติกิจกรรมทั้งหมด ${escapeHtml(activities.length.toLocaleString('th-TH'))} รายการ</span>
    <span class="summary-cost">รวมค่าซ่อมบำรุงทั้งสิ้น ${escapeHtml(formatBaht(totalRepairCost))} บาท</span>
  </footer>
</body>
</html>`;
}

/**
 * Popup-blocker-safe A4 portrait activity history printer using a hidden iframe.
 * Never calls `window.open()`.
 */
export async function printVehicleActivitiesReport(
  options: PrintVehicleActivitiesReportOptions
): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  let cleaned = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    window.removeEventListener('afterprint', cleanup);
    try {
      iframe.contentWindow?.removeEventListener('afterprint', cleanup);
    } catch {
      // Ignore cross-origin / detached iframe errors
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  try {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      return;
    }

    doc.open();
    doc.write(buildVehicleActivitiesReportHtml(options));
    doc.close();

    // Give webfont (Sarabun) a brief window to finish loading without blocking offline environments
    if (doc.fonts?.ready) {
      let fontTimer: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<void>((resolve) => {
        fontTimer = setTimeout(resolve, 1500);
      });
      try {
        await Promise.race([doc.fonts.ready.then(() => undefined), timeout]);
      } finally {
        if (fontTimer !== null) {
          clearTimeout(fontTimer);
        }
      }
    }

    win.addEventListener('afterprint', cleanup, { once: true });
    window.addEventListener('afterprint', cleanup, { once: true });
    fallbackTimer = setTimeout(cleanup, 60_000);

    win.focus();
    win.print();
  } catch {
    cleanup();
  }
}
