import {
  computeNineStatusSummary,
  groupCarsForReport,
  groupOthersForReport,
  groupVesselsForReport,
  resolveVehicleAssetCategory,
} from '@/lib/reportUtils';
import { VEHICLE_STATUS_MAP } from '@/lib/vehicleStatus';
import { formatVehicleCaretakerPositionLevel } from '@/lib/caretakerFormatter';
import type { VehicleEnrichedRow, VehicleStatusCode } from '@/types/vehicle.types';
import type { VehiclesRegistryPrintPayload } from './vehiclePrintNavigation';
import {
  A4_PORTRAIT_HEIGHT,
  A4_PORTRAIT_WIDTH,
  PRINT_FONT_FAMILY,
  createPrintCanvas,
  drawWrappedCellLines,
  ensureSarabunLoaded,
  formatThaiDateLong,
  formatThaiDateShort,
  toThaiDigits,
  wrapCanvasText,
} from './vehiclePrintUtils';

export interface RegistryRenderOptions {
  useThaiNumerals?: boolean;
  reportHeaderOrg?: string;
  reportHeaderSub?: string;
}

const MARGIN_X = 110;
const MARGIN_TOP = 100;
const MARGIN_BOTTOM = 110;
const CONTENT_W = A4_PORTRAIT_WIDTH - MARGIN_X * 2; // 2260px
const BOTTOM_LIMIT_Y = A4_PORTRAIT_HEIGHT - MARGIN_BOTTOM;

// 7 columns summing to 2260px
const COLS = [
  { key: 'seq', label: 'ลำดับ', width: 100, align: 'center' as const },
  { key: 'code', label: 'รหัส', width: 170, align: 'center' as const },
  { key: 'label', label: 'ทะเบียน / ชื่อเรือ / ทรัพย์สิน', width: 470, align: 'left' as const },
  { key: 'detail', label: 'ประเภท / รายละเอียด', width: 430, align: 'left' as const },
  { key: 'caretaker', label: 'ผู้ดูแล / สังกัด', width: 510, align: 'left' as const },
  { key: 'expiry', label: 'วันสิ้นอายุ', width: 240, align: 'center' as const },
  { key: 'status', label: 'สถานะ', width: 340, align: 'center' as const },
] as const;

const STATUS_BADGE_COLORS: Record<VehicleStatusCode, { bg: string; text: string }> = {
  NORMAL: { bg: '#DCFCE7', text: '#166534' },
  WARNING: { bg: '#FEF3C7', text: '#92400E' },
  EXPIRED: { bg: '#FFE4E6', text: '#BE123C' },
  MAINTENANCE: { bg: '#E0F2FE', text: '#075985' },
  MAINTENANCE_WARNING: { bg: '#FEF3C7', text: '#9A3412' },
  MAINTENANCE_EXPIRED: { bg: '#FFE4E6', text: '#9F1239' },
  DECOMMISSIONED: { bg: '#F1F5F9', text: '#475569' },
  DISPOSED: { bg: '#E2E8F0', text: '#334155' },
};

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  y: number;
}

type RenderBlock =
  | { type: 'sectionHeader'; title: string; count: number; accent: string }
  | { type: 'subGroupHeader'; title: string; count: number }
  | { type: 'tableHeader' }
  | { type: 'row'; seq: number; vehicle: VehicleEnrichedRow };

function buildBlocks(vehicles: VehicleEnrichedRow[]): RenderBlock[] {
  const cars = vehicles.filter((v) => resolveVehicleAssetCategory(v) === 'CAR');
  const vessels = vehicles.filter((v) => resolveVehicleAssetCategory(v) === 'VESSEL');
  const others = vehicles.filter((v) => resolveVehicleAssetCategory(v) === 'OTHER');

  const blocks: RenderBlock[] = [];

  // Part 1: Cars
  if (cars.length > 0) {
    blocks.push({
      type: 'sectionHeader',
      title: 'ส่วนที่ 1: รถราชการ',
      count: cars.length,
      accent: '#5B21B6',
    });
    const carGroups = groupCarsForReport(cars);
    let seq = 0;
    for (const deptGroup of carGroups) {
      const deptCount = deptGroup.types.reduce(
        (sum, t) => sum + t.statuses.reduce((s2, st) => s2 + st.rows.length, 0),
        0
      );
      blocks.push({
        type: 'subGroupHeader',
        title: `สังกัด: ${deptGroup.department}`,
        count: deptCount,
      });
      blocks.push({ type: 'tableHeader' });
      for (const typeGroup of deptGroup.types) {
        for (const stGroup of typeGroup.statuses) {
          for (const v of stGroup.rows) {
            seq += 1;
            blocks.push({ type: 'row', seq, vehicle: v });
          }
        }
      }
    }
  }

  // Part 2: Vessels
  if (vessels.length > 0) {
    blocks.push({
      type: 'sectionHeader',
      title: 'ส่วนที่ 2: เรือราชการ',
      count: vessels.length,
      accent: '#0284C7',
    });
    const vesselGroups = groupVesselsForReport(vessels);
    let seq = 0;
    for (const deptGroup of vesselGroups) {
      const deptCount = deptGroup.statuses.reduce((s2, st) => s2 + st.rows.length, 0);
      blocks.push({
        type: 'subGroupHeader',
        title: `สังกัด: ${deptGroup.department}`,
        count: deptCount,
      });
      blocks.push({ type: 'tableHeader' });
      for (const stGroup of deptGroup.statuses) {
        for (const v of stGroup.rows) {
          seq += 1;
          blocks.push({ type: 'row', seq, vehicle: v });
        }
      }
    }
  }

  // Part 3: Others (Mooring Poles)
  if (others.length > 0) {
    blocks.push({
      type: 'sectionHeader',
      title: 'ส่วนที่ 3: อื่นๆ (เสาผูกเรือ)',
      count: others.length,
      accent: '#D97706',
    });
    const otherGroups = groupOthersForReport(others);
    let seq = 0;
    for (const deptGroup of otherGroups) {
      const deptCount = deptGroup.types.reduce(
        (sum, t) => sum + t.statuses.reduce((s2, st) => s2 + st.rows.length, 0),
        0
      );
      blocks.push({
        type: 'subGroupHeader',
        title: `สังกัด: ${deptGroup.department}`,
        count: deptCount,
      });
      blocks.push({ type: 'tableHeader' });
      for (const typeGroup of deptGroup.types) {
        for (const stGroup of typeGroup.statuses) {
          for (const v of stGroup.rows) {
            seq += 1;
            blocks.push({ type: 'row', seq, vehicle: v });
          }
        }
      }
    }
  }

  return blocks;
}

function drawFirstPageHeader(
  ctx: CanvasRenderingContext2D,
  payload: VehiclesRegistryPrintPayload,
  headerOrg: string,
  headerSub: string,
  useThaiNumerals: boolean
): number {
  let y = MARGIN_TOP;

  // Top accent bar
  ctx.fillStyle = '#5B21B6';
  ctx.fillRect(MARGIN_X, y, CONTENT_W, 10);
  ctx.fillStyle = '#F6DE51';
  ctx.fillRect(MARGIN_X, y + 10, CONTENT_W, 5);
  y += 32;

  // Organization Header
  ctx.fillStyle = '#24124A';
  ctx.font = `700 44px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(toThaiDigits(headerOrg || 'สำนักเทศกิจ กรุงเทพมหานคร', useThaiNumerals), A4_PORTRAIT_WIDTH / 2, y);
  y += 56;

  const subParts = [headerSub, payload.departmentLabel].filter(Boolean);
  if (subParts.length > 0) {
    ctx.fillStyle = '#475569';
    ctx.font = `600 32px ${PRINT_FONT_FAMILY}`;
    ctx.fillText(toThaiDigits(subParts.join(' · '), useThaiNumerals), A4_PORTRAIT_WIDTH / 2, y);
    y += 44;
  }

  ctx.fillStyle = '#0F172A';
  ctx.font = `700 38px ${PRINT_FONT_FAMILY}`;
  ctx.fillText('รายงานสรุปทะเบียนยานพาหนะและทรัพย์สินราชการ', A4_PORTRAIT_WIDTH / 2, y);
  y += 52;

  // Metadata strip
  const printedDate = formatThaiDateLong(payload.printedAtIso, useThaiNumerals);
  const preparedBy = payload.preparedByPosition
    ? `${payload.preparedByName} (${payload.preparedByPosition})`
    : payload.preparedByName;
  const metaLine = `วันที่พิมพ์: ${printedDate}   |   ผู้จัดทำ: ${preparedBy}   |   รวมทั้งหมด ${toThaiDigits(
    payload.vehicles.length.toLocaleString('en-US'),
    useThaiNumerals
  )} รายการ`;

  ctx.fillStyle = '#334155';
  ctx.font = `400 26px ${PRINT_FONT_FAMILY}`;
  ctx.fillText(toThaiDigits(metaLine, useThaiNumerals), A4_PORTRAIT_WIDTH / 2, y);
  y += 38;

  if (payload.filterSummary) {
    ctx.fillStyle = '#64748B';
    ctx.font = `400 24px ${PRINT_FONT_FAMILY}`;
    ctx.fillText(toThaiDigits(`เงื่อนไขการกรอง: ${payload.filterSummary}`, useThaiNumerals), A4_PORTRAIT_WIDTH / 2, y);
    y += 34;
  }

  y += 14;

  // 9-Status KPI Summary Strip
  const summary = computeNineStatusSummary(payload.vehicles);
  const kpiItems: Array<{ label: string; value: number; accent: string }> = [
    { label: 'ทั้งหมด', value: summary.total, accent: '#5B21B6' },
    { label: 'ปกติ', value: summary.normal, accent: '#059669' },
    { label: 'ใกล้หมดอายุ', value: summary.warning, accent: '#D97706' },
    { label: 'ขาดต่ออายุ', value: summary.expired, accent: '#E11D48' },
    { label: 'ซ่อมบำรุง', value: summary.maintenance, accent: '#0284C7' },
    { label: 'ซ่อมฯ/ใกล้หมด', value: summary.maintenance_warning, accent: '#B45309' },
    { label: 'ซ่อมฯ/ขาดต่อ', value: summary.maintenance_expired, accent: '#BE123C' },
    { label: 'ยุบสภาพ', value: summary.decommissioned, accent: '#64748B' },
    { label: 'จำหน่าย', value: summary.disposed, accent: '#475569' },
  ];

  const gap = 12;
  const boxW = (CONTENT_W - gap * (kpiItems.length - 1)) / kpiItems.length;
  const boxH = 118;

  kpiItems.forEach((item, idx) => {
    const bx = MARGIN_X + idx * (boxW + gap);
    ctx.fillStyle = '#FAF8FF';
    ctx.fillRect(bx, y, boxW, boxH);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, y, boxW, boxH);

    // Top color accent strip
    ctx.fillStyle = item.accent;
    ctx.fillRect(bx, y, boxW, 8);

    // Label
    ctx.fillStyle = '#475569';
    ctx.font = `700 21px ${PRINT_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText(item.label, bx + boxW / 2, y + 20);

    // Count
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 40px ${PRINT_FONT_FAMILY}`;
    ctx.fillText(
      toThaiDigits(item.value.toLocaleString('en-US'), useThaiNumerals),
      bx + boxW / 2,
      y + 54
    );
  });

  ctx.textAlign = 'left';
  return y + boxH + 30;
}

function drawContinuationHeader(
  ctx: CanvasRenderingContext2D,
  headerOrg: string,
  useThaiNumerals: boolean
): number {
  let y = MARGIN_TOP;
  ctx.fillStyle = '#24124A';
  ctx.font = `700 30px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    toThaiDigits(`${headerOrg || 'สำนักเทศกิจ'} — รายงานสรุปทะเบียนยานพาหนะและทรัพย์สิน (ต่อ)`, useThaiNumerals),
    MARGIN_X,
    y
  );
  y += 42;
  ctx.strokeStyle = '#5B21B6';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, y);
  ctx.lineTo(MARGIN_X + CONTENT_W, y);
  ctx.stroke();
  return y + 20;
}

function drawTableHeader(ctx: CanvasRenderingContext2D, y: number): number {
  const rowH = 58;
  ctx.fillStyle = '#EDE9FE';
  ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

  ctx.font = `700 24px ${PRINT_FONT_FAMILY}`;
  ctx.fillStyle = '#1E1B4B';

  let x = MARGIN_X;
  for (const col of COLS) {
    if (x > MARGIN_X) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH);
      ctx.stroke();
    }
    drawWrappedCellLines(ctx, [col.label], x, y, col.width, rowH, {
      align: 'center',
      valign: 'middle',
      lineHeight: 28,
      color: '#1E1B4B',
    });
    x += col.width;
  }

  return y + rowH;
}

function buildRowCells(v: VehicleEnrichedRow, seq: number, useThaiNumerals: boolean): string[] {
  const cat = resolveVehicleAssetCategory(v);
  const st = v.computed_status_code || v.status_code;
  const labelText =
    cat === 'OTHER'
      ? v.asset_name || v.vehicle_label || '-'
      : v.vehicle_label || v.license_plate || '-';

  const detailParts: string[] = [v.vehicle_type_name || 'ไม่ระบุประเภท'];
  if (cat === 'CAR') {
    const usageLabel = v.vehicle_usage_type === 'POSITION' ? 'รถประจำตำแหน่ง' : 'ส่วนกลาง/รับรอง';
    detailParts.push(usageLabel);
    const bm = [v.brand, v.model].filter(Boolean).join(' ');
    if (bm) detailParts.push(bm);
  } else if (cat === 'VESSEL') {
    if (v.vessel_license_no) detailParts.push(`ใบอนุญาต: ${v.vessel_license_no}`);
  } else {
    if (v.license_no) detailParts.push(`ใบอนุญาต: ${v.license_no}`);
    const linked = v.linked_vessels_count ?? v.linked_vessels?.length ?? 0;
    if (linked > 0) detailParts.push(`ผูกเรือ ${linked} ลำ`);
  }

  const posLevel = formatVehicleCaretakerPositionLevel(v);
  const caretakerLines: string[] = [];
  if (v.caretaker_name) {
    caretakerLines.push(posLevel ? `${v.caretaker_name} (${posLevel})` : v.caretaker_name);
  }
  const orgText = [v.department_name || v.office_name, v.division_name]
    .filter(Boolean)
    .join(' · ');
  if (orgText) caretakerLines.push(orgText);

  return [
    toThaiDigits(seq, useThaiNumerals),
    toThaiDigits(v.vehicle_code || '-', useThaiNumerals),
    toThaiDigits(labelText, useThaiNumerals),
    toThaiDigits(detailParts.join(' · '), useThaiNumerals),
    toThaiDigits(caretakerLines.join('\n') || '-', useThaiNumerals),
    formatThaiDateShort(v.current_expiry_date, useThaiNumerals),
    VEHICLE_STATUS_MAP[st]?.labelTh ?? st,
  ];
}

export async function renderRegistryPages(
  payload: VehiclesRegistryPrintPayload,
  options: RegistryRenderOptions = {}
): Promise<string[]> {
  await ensureSarabunLoaded();

  const useThaiNumerals = options.useThaiNumerals ?? false;
  const headerOrg = options.reportHeaderOrg ?? payload.reportHeaderOrg;
  const headerSub = options.reportHeaderSub ?? payload.reportHeaderSub;

  const pages: PageState[] = [];
  const startNewPage = (isFirst: boolean): PageState => {
    const { canvas, ctx } = createPrintCanvas(A4_PORTRAIT_WIDTH, A4_PORTRAIT_HEIGHT);
    const y = isFirst
      ? drawFirstPageHeader(ctx, payload, headerOrg, headerSub, useThaiNumerals)
      : drawContinuationHeader(ctx, headerOrg, useThaiNumerals);
    const state: PageState = { canvas, ctx, y };
    pages.push(state);
    return state;
  };

  let page = startNewPage(true);
  const blocks = buildBlocks(payload.vehicles);

  if (blocks.length === 0) {
    const { ctx } = page;
    ctx.fillStyle = '#64748B';
    ctx.font = `600 32px ${PRINT_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.fillText('ไม่พบข้อมูลยานพาหนะและทรัพย์สินตามเงื่อนไขที่เลือก', A4_PORTRAIT_WIDTH / 2, page.y + 80);
  } else {
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];

      if (block.type === 'sectionHeader') {
        const needed = 180; // Keep section header with at least subgroup + table header
        if (page.y + needed > BOTTOM_LIMIT_Y) {
          page = startNewPage(false);
        }
        const { ctx } = page;
        const barH = 56;
        ctx.fillStyle = block.accent;
        ctx.fillRect(MARGIN_X, page.y, CONTENT_W, barH);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 28px ${PRINT_FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(toThaiDigits(block.title, useThaiNumerals), MARGIN_X + 20, page.y + barH / 2);
        ctx.textAlign = 'right';
        ctx.fillText(
          toThaiDigits(`รวม ${block.count.toLocaleString('en-US')} รายการ`, useThaiNumerals),
          MARGIN_X + CONTENT_W - 20,
          page.y + barH / 2
        );
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        page.y += barH + 10;
        continue;
      }

      if (block.type === 'subGroupHeader') {
        const needed = 140;
        if (page.y + needed > BOTTOM_LIMIT_Y) {
          page = startNewPage(false);
        }
        const { ctx } = page;
        const barH = 46;
        ctx.fillStyle = '#F5F3FF';
        ctx.fillRect(MARGIN_X, page.y, CONTENT_W, barH);
        ctx.fillStyle = '#6D28D9';
        ctx.fillRect(MARGIN_X, page.y, 8, barH);
        ctx.strokeStyle = '#DDD6FE';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(MARGIN_X, page.y, CONTENT_W, barH);

        ctx.fillStyle = '#4C1D95';
        ctx.font = `700 24px ${PRINT_FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          toThaiDigits(`${block.title} (${block.count.toLocaleString('en-US')} รายการ)`, useThaiNumerals),
          MARGIN_X + 22,
          page.y + barH / 2
        );
        ctx.textBaseline = 'top';
        page.y += barH;
        continue;
      }

      if (block.type === 'tableHeader') {
        if (page.y + 115 > BOTTOM_LIMIT_Y) {
          page = startNewPage(false);
        }
        page.y = drawTableHeader(page.ctx, page.y);
        continue;
      }

      // Data row
      const cells = buildRowCells(block.vehicle, block.seq, useThaiNumerals);
      const lineHeight = 30;
      const padY = 12;
      const padX = 12;

      page.ctx.font = `400 23px ${PRINT_FONT_FAMILY}`;
      const wrappedCols = COLS.map((col, idx) =>
        wrapCanvasText(page.ctx, cells[idx], col.width - padX * 2)
      );
      const maxLines = Math.max(1, ...wrappedCols.map((l) => l.length));
      const rowH = Math.max(54, maxLines * lineHeight + padY * 2);

      if (page.y + rowH > BOTTOM_LIMIT_Y) {
        page = startNewPage(false);
        page.y = drawTableHeader(page.ctx, page.y);
      }

      const { ctx } = page;
      const y = page.y;

      // Subtle zebra background
      if (block.seq % 2 === 0) {
        ctx.fillStyle = '#FAFAFC';
        ctx.fillRect(MARGIN_X, y, CONTENT_W, rowH);
      }

      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(MARGIN_X, y, CONTENT_W, rowH);

      let x = MARGIN_X;
      const st = block.vehicle.computed_status_code || block.vehicle.status_code;
      const stPalette = STATUS_BADGE_COLORS[st] ?? { bg: '#F1F5F9', text: '#0F172A' };

      COLS.forEach((col, idx) => {
        if (idx > 0) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + rowH);
          ctx.stroke();
        }

        if (col.key === 'status') {
          const pillW = col.width - 20;
          const pillH = Math.min(rowH - 14, Math.max(36, wrappedCols[idx].length * lineHeight + 10));
          const pillY = y + (rowH - pillH) / 2;
          ctx.fillStyle = stPalette.bg;
          ctx.fillRect(x + 10, pillY, pillW, pillH);
          ctx.font = `700 21px ${PRINT_FONT_FAMILY}`;
          drawWrappedCellLines(ctx, wrappedCols[idx], x + 10, pillY, pillW, pillH, {
            align: 'center',
            valign: 'middle',
            padX: 6,
            padY: 4,
            lineHeight: 26,
            color: stPalette.text,
          });
        } else {
          ctx.font =
            col.key === 'label' || col.key === 'code'
              ? `600 23px ${PRINT_FONT_FAMILY}`
              : `400 23px ${PRINT_FONT_FAMILY}`;
          drawWrappedCellLines(ctx, wrappedCols[idx], x, y, col.width, rowH, {
            align: col.align,
            valign: 'middle',
            padX,
            padY,
            lineHeight,
            color: col.key === 'code' ? '#475569' : '#0F172A',
          });
        }

        x += col.width;
      });

      page.y += rowH;
    }
  }

  // Draw footers with total page count
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    const { ctx } = p;
    ctx.fillStyle = '#64748B';
    ctx.font = `400 22px ${PRINT_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      toThaiDigits(`ระบบบริหารจัดการยานพาหนะราชการ · ${headerOrg || 'สำนักเทศกิจ'}`, useThaiNumerals),
      MARGIN_X,
      A4_PORTRAIT_HEIGHT - 70
    );
    ctx.textAlign = 'right';
    ctx.fillText(
      toThaiDigits(`หน้า ${idx + 1} / ${totalPages}`, useThaiNumerals),
      MARGIN_X + CONTENT_W,
      A4_PORTRAIT_HEIGHT - 70
    );
  });

  return pages.map((p) => p.canvas.toDataURL('image/png'));
}
