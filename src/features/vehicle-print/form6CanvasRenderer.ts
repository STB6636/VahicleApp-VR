import type {
  RepairLineItem,
  VehicleActivityRow,
  VehicleEnrichedRow,
} from '@/types/vehicle.types';
import {
  A4_PORTRAIT_HEIGHT,
  A4_PORTRAIT_WIDTH,
  FORM_BODY_FONT_PX,
  PRINT_FONT_FAMILY,
  createPrintCanvas,
  drawWrappedCellLines,
  ensureSarabunLoaded,
  formatThaiDateShort,
  splitBahtSatang,
  toThaiDigits,
  wrapCanvasText,
} from './vehiclePrintUtils';

export interface Form6RenderInput {
  vehicle: VehicleEnrichedRow;
  activities: VehicleActivityRow[];
  useThaiNumerals?: boolean;
  vehicleNameOverride?: string;
  licensePlateOverride?: string;
}

export interface Form6Entry {
  seq: number;
  odometerKm: number | null;
  items: Array<{ description: string; amount: number | null }>;
  location: string;
  inspectionDateIso: string | null;
  remarks: string;
}

const MARGIN_X = 120;
const MARGIN_TOP = 105;
const MARGIN_BOTTOM = 115;
const CONTENT_W = A4_PORTRAIT_WIDTH - MARGIN_X * 2; // 2240px
const TABLE_BOTTOM_Y = A4_PORTRAIT_HEIGHT - MARGIN_BOTTOM; // 3393px
const BORDER_COLOR = '#0F172A';

// 7 columns with split sub-columns under "จำนวนเงิน" (บาท | สต.) summing to 2240px (34px proportional Sarabun layout)
const COL_W = {
  seq: 140,
  odometer: 250,
  item: 590,
  baht: 205,
  satang: 95,
  location: 360,
  inspectionDate: 255,
  remarks: 345,
} as const;

const COL_X = {
  seq: MARGIN_X,
  odometer: MARGIN_X + COL_W.seq,
  item: MARGIN_X + COL_W.seq + COL_W.odometer,
  baht: MARGIN_X + COL_W.seq + COL_W.odometer + COL_W.item,
  satang: MARGIN_X + COL_W.seq + COL_W.odometer + COL_W.item + COL_W.baht,
  location: MARGIN_X + COL_W.seq + COL_W.odometer + COL_W.item + COL_W.baht + COL_W.satang,
  inspectionDate:
    MARGIN_X +
    COL_W.seq +
    COL_W.odometer +
    COL_W.item +
    COL_W.baht +
    COL_W.satang +
    COL_W.location,
  remarks:
    MARGIN_X +
    COL_W.seq +
    COL_W.odometer +
    COL_W.item +
    COL_W.baht +
    COL_W.satang +
    COL_W.location +
    COL_W.inspectionDate,
} as const;

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tableTopY: number;
  headerTopTierH: number;
  bodyStartY: number;
  y: number;
}

function normalizeItemsForEntry(
  repairItems: RepairLineItem[] | null | undefined,
  fallbackDescription: string | null | undefined,
  fallbackCost: number | null | undefined
): Array<{ description: string; amount: number | null }> {
  const validItems = Array.isArray(repairItems)
    ? repairItems
        .map((it) => ({
          description: String(it?.description ?? '').trim(),
          amount:
            it?.amount !== undefined && it?.amount !== null && Number.isFinite(Number(it.amount))
              ? Number(it.amount)
              : null,
        }))
        .filter((it) => it.description.length > 0 || (it.amount !== null && it.amount > 0))
    : [];

  if (validItems.length > 0) {
    return validItems;
  }

  return [
    {
      description: fallbackDescription?.trim() || 'ซ่อมบำรุง',
      amount:
        fallbackCost !== undefined && fallbackCost !== null && Number.isFinite(Number(fallbackCost))
          ? Number(fallbackCost)
          : null,
    },
  ];
}

/**
 * Format structured multi-line Form 6 remarks from paired/unpaired maintenance activities.
 * Returns empty string when neither activity contains remarks or details.
 */
export function formatForm6Remarks(
  sendAct: VehicleActivityRow | null,
  completeAct: VehicleActivityRow | null
): string {
  const sections: string[] = [];

  const sendLines = [sendAct?.remarks?.trim(), sendAct?.details?.trim()]
    .filter((v): v is string => Boolean(v))
    .map((v) => `- ${v}`);
  if (sendLines.length > 0) {
    sections.push(['กรณีส่งซ่อม', ...sendLines].join('\n'));
  }

  const completeLines = [completeAct?.remarks?.trim(), completeAct?.details?.trim()]
    .filter((v): v is string => Boolean(v))
    .map((v) => `- ${v}`);
  if (completeLines.length > 0) {
    sections.push(['หลังซ่อม/ผลการซ่อม', ...completeLines].join('\n'));
  }

  return sections.join('\n');
}

const GOV_LOCATION_PREFIX_RE =
  /^(?:กอง|สำนัก|สำนักงาน|ฝ่าย|ส่วน|กลุ่มงาน|กรม|กระทรวง|เทศบาล|องค์การบริหาร|ศูนย์เครื่องจักรกล|ศูนย์ควบคุม)/u;

const COMMERCIAL_LOCATION_PREFIX_RE =
  /^(?:บริษัท|บจก\.?|บมจ\.?|บ\.|ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|ห้างหุ้นส่วน|หจก\.?|หสม\.?|ห้าง\s|ร้าน|อู่|ศูนย์บริการ|ศูนย์ซ่อม|ศูนย์จำหน่าย|ศูนย์มาตรฐาน|ศูนย์ฯ|ศูนย์(?:โตโยต้า|ฮอนด้า|อีซูซุ|นิสสัน|มิตซูบิชิ|ฟอร์ด|มาสด้า|ซูซูกิ|เชฟโรเลต|ฮีโน่|เบนซ์|บีเอ็มดับเบิลยู|ยามาฮ่า|คาวาซากิ))/u;

const COMMERCIAL_LOCATION_SUFFIX_RE =
  /(?:จำกัด(?:\s*\(มหาชน\))?|\(มหาชน\)|เซอร์วิส|เซอวิส|มอเตอร์ส?|ออโต้|การช่าง|การยาง|co\.?,?\s*ltd\.?|ltd\.?|corp\.?|inc\.?|services?|motors?|auto|garage)$/iu;

/**
 * Format Form 6 repair location (`สถานที่ซ่อม`):
 * - Preserves user-supplied explicit line breaks (normalizing internal spaces per line).
 * - Keeps commercial companies / shops / service centers intact on a single line.
 * - Splits government/agency unit names on spaces into separate lines, keeping
 *   standalone numeric tokens (Arabic or Thai digits) attached to the preceding line.
 */
export function formatForm6RepairLocation(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '-';

  if (/\r?\n/.test(trimmed)) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    return lines.join('\n') || '-';
  }

  const normalized = trimmed.replace(/\s+/g, ' ');
  const isCommercial =
    COMMERCIAL_LOCATION_PREFIX_RE.test(normalized) ||
    (!GOV_LOCATION_PREFIX_RE.test(normalized) && COMMERCIAL_LOCATION_SUFFIX_RE.test(normalized));

  if (isCommercial) {
    return normalized;
  }

  const tokens = normalized.split(' ').filter(Boolean);
  const lines: string[] = [];
  for (const token of tokens) {
    if (/^[0-9๐-๙]+$/u.test(token) && lines.length > 0) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${token}`;
    } else {
      lines.push(token);
    }
  }

  return lines.join('\n') || '-';
}

/**
 * Transform maintenance activities (MAINTENANCE_SEND / MAINTENANCE_COMPLETE) into ordered Form 6 rows.
 * Populates `วันตรวจรับ` strictly from `start_date` of `MAINTENANCE_COMPLETE`.
 */
export function buildForm6Entries(activities: VehicleActivityRow[]): Form6Entry[] {
  const maint = [...activities]
    .filter(
      (a) => a.activity_type === 'MAINTENANCE_SEND' || a.activity_type === 'MAINTENANCE_COMPLETE'
    )
    .sort((a, b) => {
      const dateA = a.start_date || a.recorded_at || '';
      const dateB = b.start_date || b.recorded_at || '';
      const cmp = dateA.localeCompare(dateB);
      if (cmp !== 0) return cmp;
      return (a.recorded_at || '').localeCompare(b.recorded_at || '');
    });

  const entries: Form6Entry[] = [];
  let pendingSend: VehicleActivityRow | null = null;

  for (const act of maint) {
    if (act.activity_type === 'MAINTENANCE_SEND') {
      if (pendingSend) {
        // Previous send had no completion yet — emit it before tracking the new send
        entries.push({
          seq: entries.length + 1,
          odometerKm: pendingSend.odometer_km ?? null,
          items: normalizeItemsForEntry(
            pendingSend.repair_items,
            pendingSend.details,
            pendingSend.repair_cost
          ),
          location: formatForm6RepairLocation(pendingSend.location),
          inspectionDateIso: null,
          remarks: formatForm6Remarks(pendingSend, null),
        });
      }
      pendingSend = act;
      continue;
    }

    // MAINTENANCE_COMPLETE
    const odometerKm = act.odometer_km ?? pendingSend?.odometer_km ?? null;
    const location = formatForm6RepairLocation(act.location?.trim() || pendingSend?.location);
    const items = normalizeItemsForEntry(
      act.repair_items?.length ? act.repair_items : pendingSend?.repair_items,
      act.details || pendingSend?.details,
      act.repair_cost ?? pendingSend?.repair_cost ?? null
    );

    entries.push({
      seq: entries.length + 1,
      odometerKm,
      items,
      location,
      inspectionDateIso: act.start_date || null,
      remarks: formatForm6Remarks(pendingSend, act),
    });
    pendingSend = null;
  }

  if (pendingSend) {
    entries.push({
      seq: entries.length + 1,
      odometerKm: pendingSend.odometer_km ?? null,
      items: normalizeItemsForEntry(
        pendingSend.repair_items,
        pendingSend.details,
        pendingSend.repair_cost
      ),
      location: formatForm6RepairLocation(pendingSend.location),
      inspectionDateIso: null,
      remarks: formatForm6Remarks(pendingSend, null),
    });
  }

  return entries;
}

function resolveVehicleTitleName(v: VehicleEnrichedRow): string {
  const brandModel = [v.brand?.trim(), v.model?.trim()].filter(Boolean).join(' ');
  if (brandModel) return brandModel;
  return v.vehicle_type_name?.trim() || v.vehicle_label || '-';
}

function resolveVehiclePlate(v: VehicleEnrichedRow): string {
  const plate = [v.license_plate?.trim(), v.province?.trim()].filter(Boolean).join(' ');
  return plate || v.vessel_license_no?.trim() || v.vehicle_label || '-';
}

function drawDottedField(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  x: number,
  y: number,
  fieldWidth: number
): number {
  ctx.save();
  ctx.fillStyle = BORDER_COLOR;
  ctx.font = `600 36px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(label, x, y);
  const labelW = ctx.measureText(label).width;

  const lineStartX = x + labelW + 14;
  const lineEndX = x + fieldWidth;
  const baselineY = y + 44;

  // Dotted underline
  ctx.strokeStyle = BORDER_COLOR;
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.moveTo(lineStartX, baselineY);
  ctx.lineTo(lineEndX, baselineY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Filled value centered over dotted line — step down font size cleanly (36px -> 26px) instead of squishing
  if (value.trim()) {
    const trimmedVal = value.trim();
    const valueMaxW = Math.max(1, lineEndX - lineStartX - 16);
    let chosenFs = 26;
    for (let fs = 36; fs >= 26; fs -= 2) {
      ctx.font = `700 ${fs}px ${PRINT_FONT_FAMILY}`;
      if (ctx.measureText(trimmedVal).width <= valueMaxW) {
        chosenFs = fs;
        break;
      }
    }
    ctx.font = `700 ${chosenFs}px ${PRINT_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    const yOffset = Math.round((36 - chosenFs) / 2);
    ctx.fillText(trimmedVal, (lineStartX + lineEndX) / 2, y + yOffset);
  }

  ctx.restore();
  return lineEndX;
}

function drawForm6Header(
  ctx: CanvasRenderingContext2D,
  input: Form6RenderInput,
  useThaiNumerals: boolean
): { tableTopY: number; headerTopTierH: number; bodyStartY: number } {
  // Top-right official label: แบบ ๖
  ctx.fillStyle = BORDER_COLOR;
  ctx.font = `700 38px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(toThaiDigits('แบบ 6', useThaiNumerals), MARGIN_X + CONTENT_W, MARGIN_TOP);

  // Centered title: รายละเอียดการซ่อมบำรุง
  let y = MARGIN_TOP + 24;
  ctx.font = `700 48px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.fillText('รายละเอียดการซ่อมบำรุง', A4_PORTRAIT_WIDTH / 2, y);
  y += 74;

  // Subtitle line: รถ .................. หมายเลขทะเบียน ..................
  const vehicleName = toThaiDigits(
    input.vehicleNameOverride?.trim() || resolveVehicleTitleName(input.vehicle),
    useThaiNumerals
  );
  const plateText = toThaiDigits(
    input.licensePlateOverride?.trim() || resolveVehiclePlate(input.vehicle),
    useThaiNumerals
  );

  const leftFieldW = 1060;
  const gap = 50;
  const rightFieldW = CONTENT_W - leftFieldW - gap;

  drawDottedField(ctx, 'รถ', vehicleName, MARGIN_X, y, leftFieldW);
  drawDottedField(ctx, 'หมายเลขทะเบียน', plateText, MARGIN_X + leftFieldW + gap, y, rightFieldW);
  y += 72;

  const tableTopY = y;
  const headerTopTierH = 60;
  const headerBottomTierH = 56;
  const headerTotalH = headerTopTierH + headerBottomTierH;

  // Header background tint
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(MARGIN_X, tableTopY, CONTENT_W, headerTotalH);

  // Header box + horizontal split for จำนวนเงิน -> บาท | สต.
  ctx.strokeStyle = BORDER_COLOR;
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN_X, tableTopY, CONTENT_W, headerTotalH);

  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(COL_X.baht, tableTopY + headerTopTierH);
  ctx.lineTo(COL_X.location, tableTopY + headerTopTierH);
  ctx.stroke();

  // Header text labels
  ctx.font = `700 32px ${PRINT_FONT_FAMILY}`;
  const seqHeaderLines = wrapCanvasText(ctx, 'ลำดับที่', COL_W.seq - 16);

  drawWrappedCellLines(ctx, seqHeaderLines, COL_X.seq, tableTopY, COL_W.seq, headerTotalH, {
    align: 'center',
    valign: 'middle',
    padX: 8,
    padY: 6,
    lineHeight: 38,
    color: BORDER_COLOR,
  });
  drawWrappedCellLines(
    ctx,
    ['เลขระยะทาง', 'เมื่อเข้าซ่อม'],
    COL_X.odometer,
    tableTopY,
    COL_W.odometer,
    headerTotalH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 38, color: BORDER_COLOR }
  );
  drawWrappedCellLines(ctx, ['รายการซ่อม'], COL_X.item, tableTopY, COL_W.item, headerTotalH, {
    align: 'center',
    valign: 'middle',
    padX: 8,
    padY: 6,
    lineHeight: 38,
    color: BORDER_COLOR,
  });
  drawWrappedCellLines(
    ctx,
    ['จำนวนเงิน'],
    COL_X.baht,
    tableTopY,
    COL_W.baht + COL_W.satang,
    headerTopTierH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 38, color: BORDER_COLOR }
  );
  drawWrappedCellLines(
    ctx,
    ['บาท'],
    COL_X.baht,
    tableTopY + headerTopTierH,
    COL_W.baht,
    headerBottomTierH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 36, color: BORDER_COLOR }
  );
  drawWrappedCellLines(
    ctx,
    ['สต.'],
    COL_X.satang,
    tableTopY + headerTopTierH,
    COL_W.satang,
    headerBottomTierH,
    { align: 'center', valign: 'middle', padX: 6, padY: 6, lineHeight: 36, color: BORDER_COLOR }
  );
  drawWrappedCellLines(
    ctx,
    ['สถานที่ซ่อม'],
    COL_X.location,
    tableTopY,
    COL_W.location,
    headerTotalH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 38, color: BORDER_COLOR }
  );
  drawWrappedCellLines(
    ctx,
    ['วันตรวจรับ'],
    COL_X.inspectionDate,
    tableTopY,
    COL_W.inspectionDate,
    headerTotalH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 38, color: BORDER_COLOR }
  );
  drawWrappedCellLines(
    ctx,
    ['หมายเหตุ'],
    COL_X.remarks,
    tableTopY,
    COL_W.remarks,
    headerTotalH,
    { align: 'center', valign: 'middle', padX: 8, padY: 6, lineHeight: 38, color: BORDER_COLOR }
  );

  return {
    tableTopY,
    headerTopTierH,
    bodyStartY: tableTopY + headerTotalH,
  };
}

function finalizeForm6PageGrid(
  page: PageState,
  pageIndex: number,
  totalPages: number,
  useThaiNumerals: boolean
): void {
  const { ctx, tableTopY, headerTopTierH } = page;
  const tableHeight = TABLE_BOTTOM_Y - tableTopY;

  ctx.save();
  ctx.strokeStyle = BORDER_COLOR;

  // Full-height outer border down to bottom margin
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN_X, tableTopY, CONTENT_W, tableHeight);

  // Full-height vertical column gridlines
  ctx.lineWidth = 2;
  const fullHeightXs = [
    COL_X.odometer,
    COL_X.item,
    COL_X.baht,
    COL_X.location,
    COL_X.inspectionDate,
    COL_X.remarks,
  ];
  for (const vx of fullHeightXs) {
    ctx.beginPath();
    ctx.moveTo(vx, tableTopY);
    ctx.lineTo(vx, TABLE_BOTTOM_Y);
    ctx.stroke();
  }

  // Split line between บาท | สต. starts below "จำนวนเงิน" top tier
  ctx.beginPath();
  ctx.moveTo(COL_X.satang, tableTopY + headerTopTierH);
  ctx.lineTo(COL_X.satang, TABLE_BOTTOM_Y);
  ctx.stroke();

  // Footer page number
  ctx.fillStyle = '#334155';
  ctx.font = `400 28px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(
    toThaiDigits(`หน้า ${pageIndex + 1} / ${totalPages}`, useThaiNumerals),
    MARGIN_X + CONTENT_W,
    TABLE_BOTTOM_Y + 26
  );
  ctx.restore();
}

export async function renderForm6Pages(input: Form6RenderInput): Promise<string[]> {
  await ensureSarabunLoaded();

  const useThaiNumerals = input.useThaiNumerals ?? true;
  const entries = buildForm6Entries(input.activities);
  const pages: PageState[] = [];

  const startNewPage = (): PageState => {
    const { canvas, ctx } = createPrintCanvas(A4_PORTRAIT_WIDTH, A4_PORTRAIT_HEIGHT);
    const { tableTopY, headerTopTierH, bodyStartY } = drawForm6Header(ctx, input, useThaiNumerals);
    const state: PageState = {
      canvas,
      ctx,
      tableTopY,
      headerTopTierH,
      bodyStartY,
      y: bodyStartY,
    };
    pages.push(state);
    return state;
  };

  let page = startNewPage();
  const lineHeight = 46;
  const padX = 12;
  const padY = 10;

  for (const entry of entries) {
    page.ctx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;

    const seqText = toThaiDigits(entry.seq, useThaiNumerals);
    const odoText =
      entry.odometerKm !== null && Number.isFinite(entry.odometerKm)
        ? toThaiDigits(entry.odometerKm.toLocaleString('en-US'), useThaiNumerals)
        : '-';
    const odoLines = wrapCanvasText(page.ctx, odoText, COL_W.odometer - padX * 2);
    const locationLines = wrapCanvasText(
      page.ctx,
      toThaiDigits(entry.location, useThaiNumerals),
      COL_W.location - padX * 2
    );
    const inspDateText = formatThaiDateShort(entry.inspectionDateIso, useThaiNumerals);
    const inspDateLines = wrapCanvasText(page.ctx, inspDateText, COL_W.inspectionDate - 16);
    const remarksLines = wrapCanvasText(
      page.ctx,
      toThaiDigits(entry.remarks, useThaiNumerals),
      COL_W.remarks - padX * 2
    );

    // Measure each repair line item individually so multi-row repair_items align per-row with บาท | สต.
    const measuredItems = entry.items.map((item, idx) => {
      const prefix = entry.items.length > 1 ? `${toThaiDigits(idx + 1, useThaiNumerals)}. ` : '';
      const descLines = wrapCanvasText(
        page.ctx,
        `${prefix}${toThaiDigits(item.description, useThaiNumerals)}`,
        COL_W.item - padX * 2
      );
      const money = splitBahtSatang(item.amount);
      const bahtText = toThaiDigits(money.baht, useThaiNumerals);
      const satangText = toThaiDigits(money.satang, useThaiNumerals);
      const subRowH = Math.max(66, descLines.length * lineHeight + padY * 2);
      return { descLines, bahtText, satangText, subRowH };
    });

    const itemsTotalH = measuredItems.reduce((sum, it) => sum + it.subRowH, 0);
    const sideColsMinH = Math.max(
      odoLines.length * lineHeight + padY * 2,
      locationLines.length * lineHeight + padY * 2,
      inspDateLines.length * lineHeight + padY * 2,
      remarksLines.length * lineHeight + padY * 2,
      66
    );
    const entryTotalH = Math.max(itemsTotalH, sideColsMinH);

    // If entire entry fits on a fresh page and overflows current page, break cleanly before entry
    if (page.y + entryTotalH > TABLE_BOTTOM_Y && page.y > page.bodyStartY) {
      page = startNewPage();
    }

    const { ctx } = page;
    const entryStartY = page.y;

    ctx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;
    // Draw shared entry-level columns at top of entry block
    drawWrappedCellLines(ctx, [seqText], COL_X.seq, entryStartY, COL_W.seq, entryTotalH, {
      align: 'center',
      valign: 'top',
      padX: 8,
      padY,
      lineHeight,
      color: BORDER_COLOR,
    });
    drawWrappedCellLines(
      ctx,
      odoLines,
      COL_X.odometer,
      entryStartY,
      COL_W.odometer,
      entryTotalH,
      {
        align: 'right',
        valign: 'top',
        padX,
        padY,
        lineHeight,
        color: BORDER_COLOR,
      }
    );
    drawWrappedCellLines(
      ctx,
      locationLines,
      COL_X.location,
      entryStartY,
      COL_W.location,
      entryTotalH,
      {
        align: 'left',
        valign: 'top',
        padX,
        padY,
        lineHeight,
        color: BORDER_COLOR,
      }
    );
    drawWrappedCellLines(
      ctx,
      inspDateLines,
      COL_X.inspectionDate,
      entryStartY,
      COL_W.inspectionDate,
      entryTotalH,
      {
        align: 'center',
        valign: 'top',
        padX: 8,
        padY,
        lineHeight,
        color: BORDER_COLOR,
      }
    );
    drawWrappedCellLines(
      ctx,
      remarksLines,
      COL_X.remarks,
      entryStartY,
      COL_W.remarks,
      entryTotalH,
      {
        align: 'left',
        valign: 'top',
        padX,
        padY,
        lineHeight,
        color: BORDER_COLOR,
      }
    );

    // Draw each repair item row with aligned บาท | สต.
    let itemY = entryStartY;
    measuredItems.forEach((mItem, idx) => {
      // Handle rare case where a single maintenance entry has so many items it spans pages
      if (itemY + mItem.subRowH > TABLE_BOTTOM_Y && itemY > page.bodyStartY) {
        page = startNewPage();
        itemY = page.bodyStartY;
      }

      const activeCtx = page.ctx;
      activeCtx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;

      drawWrappedCellLines(
        activeCtx,
        mItem.descLines,
        COL_X.item,
        itemY,
        COL_W.item,
        mItem.subRowH,
        {
          align: 'left',
          valign: 'top',
          padX,
          padY,
          lineHeight,
          color: BORDER_COLOR,
        }
      );
      drawWrappedCellLines(
        activeCtx,
        [mItem.bahtText],
        COL_X.baht,
        itemY,
        COL_W.baht,
        mItem.subRowH,
        {
          align: 'right',
          valign: 'top',
          padX,
          padY,
          lineHeight,
          color: BORDER_COLOR,
        }
      );
      drawWrappedCellLines(
        activeCtx,
        [mItem.satangText],
        COL_X.satang,
        itemY,
        COL_W.satang,
        mItem.subRowH,
        {
          align: 'center',
          valign: 'top',
          padX: 6,
          padY,
          lineHeight,
          color: BORDER_COLOR,
        }
      );

      // Subtle dashed sub-divider between multiple items within the same maintenance entry
      if (idx < measuredItems.length - 1) {
        activeCtx.save();
        activeCtx.strokeStyle = '#94A3B8';
        activeCtx.lineWidth = 1;
        activeCtx.setLineDash([4, 4]);
        activeCtx.beginPath();
        activeCtx.moveTo(COL_X.item, itemY + mItem.subRowH);
        activeCtx.lineTo(COL_X.location, itemY + mItem.subRowH);
        activeCtx.stroke();
        activeCtx.restore();
      }

      itemY += mItem.subRowH;
    });

    const nextY = page.y === entryStartY ? entryStartY + entryTotalH : itemY;
    page.ctx.strokeStyle = BORDER_COLOR;
    page.ctx.lineWidth = 1.5;
    page.ctx.beginPath();
    page.ctx.moveTo(MARGIN_X, nextY);
    page.ctx.lineTo(MARGIN_X + CONTENT_W, nextY);
    page.ctx.stroke();

    page.y = nextY;
  }

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    finalizeForm6PageGrid(p, idx, totalPages, useThaiNumerals);
  });

  return pages.map((p) => p.canvas.toDataURL('image/png'));
}
