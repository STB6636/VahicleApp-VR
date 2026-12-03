import type { VehicleEnrichedRow, VehicleUsageType } from '@/types/vehicle.types';
import {
  A4_LANDSCAPE_HEIGHT,
  A4_LANDSCAPE_WIDTH,
  FORM_BODY_FONT_PX,
  PRINT_FONT_FAMILY,
  createPrintCanvas,
  drawWrappedCellLines,
  ensureSarabunLoaded,
  formatThaiDateShort,
  toThaiDigits,
  wrapCanvasText,
} from './vehiclePrintUtils';

export interface Form12RenderInput {
  usageType: VehicleUsageType;
  vehicles: VehicleEnrichedRow[];
  headerOrgText: string;
  useThaiNumerals?: boolean;
}

const MARGIN_X = 120;
const MARGIN_TOP = 100;
const MARGIN_BOTTOM = 110;
const CONTENT_W = A4_LANDSCAPE_WIDTH - MARGIN_X * 2; // 3268px
const TABLE_BOTTOM_Y = A4_LANDSCAPE_HEIGHT - MARGIN_BOTTOM; // 2370px
const BORDER_COLOR = '#0F172A';

// Exact 9 official columns summing to 3268px (34px proportional Sarabun layout)
const FORM12_COLS = [
  { key: 'seq', label: 'ลำดับที่', width: 150, align: 'center' as const },
  { key: 'name', label: 'ชื่อของรถ', width: 380, align: 'left' as const },
  { key: 'spec', label: 'แบบ/รุ่นปี/ขนาด\n(ซีซี)', width: 510, align: 'left' as const },
  { key: 'plate', label: 'หมายเลขทะเบียน', width: 350, align: 'center' as const },
  { key: 'org', label: 'สังกัดหน่วยงาน', width: 500, align: 'left' as const },
  { key: 'price', label: 'ราคา', width: 310, align: 'right' as const },
  { key: 'acquired', label: 'วันได้มา', width: 270, align: 'center' as const },
  { key: 'disposed', label: 'วันจำหน่าย', width: 270, align: 'center' as const },
  { key: 'remarks', label: 'หมายเหตุ', width: 528, align: 'left' as const },
] as const;

export interface Form12RowData {
  id: string;
  seq: string;
  carName: string;
  specText: string;
  plateText: string;
  orgText: string;
  priceText: string;
  acquisitionText: string;
  disposalText: string;
  remarksText: string;
}

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tableTopY: number;
  bodyStartY: number;
  y: number;
}

export function buildForm12HeaderOrgText(params: {
  departmentName?: string | null;
  reportHeaderSub?: string | null;
  reportHeaderOrg?: string | null;
}): string {
  const dept = params.departmentName?.trim() || '';
  const sub = params.reportHeaderSub?.trim() || '';
  const org = params.reportHeaderOrg?.trim() || 'สำนักเทศกิจ';
  const parts: string[] = [];
  for (const seg of [dept, sub, org]) {
    if (seg && !parts.includes(seg)) {
      parts.push(seg);
    }
  }
  return parts.join(' ');
}

export function formatForm12PriceText(
  price: number | string | null | undefined,
  useThaiNumerals: boolean
): string {
  if (price === null || price === undefined) return '-';
  const rawStr = typeof price === 'string' ? price.trim() : String(price);
  if (!rawStr) return '-';
  const num = Number(rawStr);
  if (!Number.isFinite(num)) return '-';
  const formatted = num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return toThaiDigits(formatted, useThaiNumerals);
}

export function formatForm12CarName(
  v: Partial<Pick<VehicleEnrichedRow, 'vehicle_type_name' | 'brand' | 'vehicle_label'>>
): string {
  return (
    [v.vehicle_type_name?.trim(), v.brand?.trim()].filter(Boolean).join(' ') ||
    v.vehicle_label?.trim() ||
    '-'
  );
}

export function formatForm12Spec(
  v: Partial<Pick<VehicleEnrichedRow, 'model' | 'model_year' | 'engine_cc'>>
): string {
  const lines: string[] = [];

  const model = v.model?.trim();
  if (model) {
    lines.push(`- รุ่น/แบบ ${model}`);
  }

  const rawYearStr =
    v.model_year !== null && v.model_year !== undefined ? String(v.model_year).trim() : '';
  if (rawYearStr) {
    const rawYear = Number(rawYearStr);
    if (Number.isFinite(rawYear) && rawYear > 0) {
      const yearDisplay = rawYear < 2400 ? rawYear + 543 : rawYear;
      lines.push(`- ปีที่จดทะเบียน ${yearDisplay}`);
    }
  }

  const rawCcStr =
    v.engine_cc !== null && v.engine_cc !== undefined ? String(v.engine_cc).trim() : '';
  if (rawCcStr) {
    const rawCc = Number(rawCcStr);
    if (Number.isFinite(rawCc) && rawCc > 0) {
      lines.push(`- ความจุกระบอกสูบ ${rawCc.toLocaleString('en-US')} cc`);
    }
  }

  return lines.join('\n') || '-';
}

export function formatForm12Plate(
  v: Partial<
    Pick<
      VehicleEnrichedRow,
      'license_plate' | 'province' | 'vessel_license_no' | 'license_no' | 'vehicle_label'
    >
  >
): string {
  return (
    [v.license_plate?.trim(), v.province?.trim()].filter(Boolean).join('\n') ||
    v.vessel_license_no?.trim() ||
    v.license_no?.trim() ||
    v.vehicle_label?.trim() ||
    '-'
  );
}

export function formatForm12Org(
  v: Partial<Pick<VehicleEnrichedRow, 'office_name' | 'department_name' | 'division_name'>>
): string {
  const primaryOrg = v.department_name?.trim() || v.office_name?.trim() || '';
  const division = v.division_name?.trim() || '';
  const lines: string[] = [];
  if (primaryOrg) lines.push(primaryOrg);
  if (division && division !== primaryOrg) lines.push(division);
  return lines.join('\n') || '-';
}

export function buildForm12RowData(
  v: VehicleEnrichedRow,
  seq: number,
  useThaiNumerals: boolean
): Form12RowData {
  return {
    id: v.id,
    seq: toThaiDigits(seq, useThaiNumerals),
    carName: toThaiDigits(formatForm12CarName(v), useThaiNumerals),
    specText: toThaiDigits(formatForm12Spec(v), useThaiNumerals),
    plateText: toThaiDigits(formatForm12Plate(v), useThaiNumerals),
    orgText: toThaiDigits(formatForm12Org(v), useThaiNumerals),
    priceText: formatForm12PriceText(v.price, useThaiNumerals),
    acquisitionText: formatThaiDateShort(v.acquisition_date, useThaiNumerals),
    disposalText: formatThaiDateShort(v.disposal_date, useThaiNumerals),
    remarksText: toThaiDigits(v.remarks?.trim() || '-', useThaiNumerals),
  };
}

function buildForm12RowCells(
  v: VehicleEnrichedRow,
  seq: number,
  useThaiNumerals: boolean
): string[] {
  const row = buildForm12RowData(v, seq, useThaiNumerals);
  return [
    row.seq,
    row.carName,
    row.specText,
    row.plateText,
    row.orgText,
    row.priceText,
    row.acquisitionText,
    row.disposalText,
    row.remarksText,
  ];
}

function drawForm12Header(
  ctx: CanvasRenderingContext2D,
  input: Form12RenderInput,
  useThaiNumerals: boolean
): { tableTopY: number; bodyStartY: number } {
  const formTag =
    input.usageType === 'POSITION'
      ? toThaiDigits('แบบ 1', useThaiNumerals)
      : toThaiDigits('แบบ 2', useThaiNumerals);
  const titleText =
    input.usageType === 'POSITION' ? 'ประเภทรถประจำตำแหน่ง' : 'ประเภทส่วนกลาง/รถรับรอง';
  const orgText = input.headerOrgText?.trim() || 'สำนักเทศกิจ';

  // Top-right official form tag
  ctx.fillStyle = BORDER_COLOR;
  ctx.font = `700 38px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(formTag, MARGIN_X + CONTENT_W, MARGIN_TOP);

  // Centered main title
  let y = MARGIN_TOP + 22;
  ctx.font = `700 48px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.fillText(titleText, A4_LANDSCAPE_WIDTH / 2, y);
  y += 66;

  // Centered subtitle (step down font size cleanly if very long — never squish Thai glyphs with maxWidth)
  const subtitleText = toThaiDigits(`ทะเบียนรถของ ${orgText}`, useThaiNumerals);
  for (let fs = 40; fs >= 28; fs -= 2) {
    ctx.font = `600 ${fs}px ${PRINT_FONT_FAMILY}`;
    if (ctx.measureText(subtitleText).width <= CONTENT_W) {
      break;
    }
  }
  ctx.fillText(subtitleText, A4_LANDSCAPE_WIDTH / 2, y);
  y += 66;

  const tableTopY = y;
  const headerH = 112;

  // Subtle header tint for readability while staying official B&W-friendly
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(MARGIN_X, tableTopY, CONTENT_W, headerH);

  // Header horizontal lines
  ctx.strokeStyle = BORDER_COLOR;
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN_X, tableTopY, CONTENT_W, headerH);

  // Draw column header labels
  ctx.font = `700 32px ${PRINT_FONT_FAMILY}`;
  let x = MARGIN_X;
  for (const col of FORM12_COLS) {
    const labelLines = wrapCanvasText(ctx, col.label, col.width - 16);
    drawWrappedCellLines(ctx, labelLines, x, tableTopY, col.width, headerH, {
      align: 'center',
      valign: 'middle',
      padX: 8,
      padY: 8,
      lineHeight: 40,
      color: BORDER_COLOR,
    });
    x += col.width;
  }

  return { tableTopY, bodyStartY: tableTopY + headerH };
}

function finalizeForm12PageGrid(
  page: PageState,
  pageIndex: number,
  totalPages: number,
  useThaiNumerals: boolean
): void {
  const { ctx, tableTopY } = page;
  const tableHeight = TABLE_BOTTOM_Y - tableTopY;

  ctx.save();
  ctx.strokeStyle = BORDER_COLOR;

  // Outer full-height table border down to bottom margin
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN_X, tableTopY, CONTENT_W, tableHeight);

  // Full-height vertical column gridlines down to bottom margin
  ctx.lineWidth = 2;
  let x = MARGIN_X;
  for (let i = 0; i < FORM12_COLS.length - 1; i += 1) {
    x += FORM12_COLS[i].width;
    ctx.beginPath();
    ctx.moveTo(x, tableTopY);
    ctx.lineTo(x, TABLE_BOTTOM_Y);
    ctx.stroke();
  }

  // Page footer
  ctx.fillStyle = '#334155';
  ctx.font = `400 28px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(
    toThaiDigits(`หน้า ${pageIndex + 1} / ${totalPages}`, useThaiNumerals),
    MARGIN_X + CONTENT_W,
    TABLE_BOTTOM_Y + 24
  );
  ctx.restore();
}

export async function renderForm12Pages(input: Form12RenderInput): Promise<string[]> {
  await ensureSarabunLoaded();

  const useThaiNumerals = input.useThaiNumerals ?? true;
  const pages: PageState[] = [];

  const startNewPage = (): PageState => {
    const { canvas, ctx } = createPrintCanvas(A4_LANDSCAPE_WIDTH, A4_LANDSCAPE_HEIGHT);
    const { tableTopY, bodyStartY } = drawForm12Header(ctx, input, useThaiNumerals);
    const state: PageState = {
      canvas,
      ctx,
      tableTopY,
      bodyStartY,
      y: bodyStartY,
    };
    pages.push(state);
    return state;
  };

  let page = startNewPage();
  const lineHeight = 46;
  const padX = 14;
  const padY = 10;

  input.vehicles.forEach((v, idx) => {
    const cells = buildForm12RowCells(v, idx + 1, useThaiNumerals);
    page.ctx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;
    const wrappedCols = FORM12_COLS.map((col, cIdx) =>
      wrapCanvasText(page.ctx, cells[cIdx], col.width - padX * 2)
    );
    const maxLines = Math.max(1, ...wrappedCols.map((l) => l.length));
    const rowH = Math.max(66, maxLines * lineHeight + padY * 2);

    if (page.y + rowH > TABLE_BOTTOM_Y) {
      page = startNewPage();
    }

    const { ctx } = page;
    const y = page.y;

    ctx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;
    let x = MARGIN_X;
    FORM12_COLS.forEach((col, cIdx) => {
      drawWrappedCellLines(ctx, wrappedCols[cIdx], x, y, col.width, rowH, {
        align: col.align,
        valign: 'top',
        padX,
        padY,
        lineHeight,
        color: BORDER_COLOR,
      });
      x += col.width;
    });

    // Horizontal row separator
    ctx.strokeStyle = BORDER_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(MARGIN_X, y + rowH);
    ctx.lineTo(MARGIN_X + CONTENT_W, y + rowH);
    ctx.stroke();

    page.y += rowH;
  });

  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    finalizeForm12PageGrid(p, idx, totalPages, useThaiNumerals);
  });

  return pages.map((p) => p.canvas.toDataURL('image/png'));
}
