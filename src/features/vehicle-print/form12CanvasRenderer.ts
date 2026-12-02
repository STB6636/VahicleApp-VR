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

const MARGIN_X = 80;
const MARGIN_TOP = 80;
const MARGIN_BOTTOM = 110;
const CONTENT_W = A4_LANDSCAPE_WIDTH - MARGIN_X * 2; // 3348px
const TABLE_BOTTOM_Y = A4_LANDSCAPE_HEIGHT - MARGIN_BOTTOM; // 2370px
const BORDER_COLOR = '#0F172A';

// Exact 9 official columns summing to 3348px (16 pt / 67px Sarabun overflow-safe widths)
const FORM12_COLS = [
  { key: 'seq', label: 'ลำดับที่', width: 148, align: 'center' as const },
  { key: 'name', label: 'ชื่อของรถ', width: 420, align: 'left' as const },
  { key: 'spec', label: 'แบบ/รุ่นปี/ขนาด\n(ซีซี)', width: 480, align: 'left' as const },
  { key: 'plate', label: 'หมายเลขทะเบียน', width: 390, align: 'center' as const },
  { key: 'org', label: 'สังกัดหน่วยงานใด', width: 460, align: 'left' as const },
  { key: 'price', label: 'ราคา', width: 410, align: 'right' as const },
  { key: 'acquired', label: 'วันได้มา', width: 330, align: 'center' as const },
  { key: 'disposed', label: 'วันจำหน่าย', width: 330, align: 'center' as const },
  { key: 'remarks', label: 'หมายเหตุ', width: 380, align: 'left' as const },
] as const;

interface PageState {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tableTopY: number;
  bodyStartY: number;
  y: number;
}

function formatPriceText(price: number | null | undefined, useThaiNumerals: boolean): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '-';
  const formatted = price.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return toThaiDigits(formatted, useThaiNumerals);
}

function buildForm12RowCells(
  v: VehicleEnrichedRow,
  seq: number,
  useThaiNumerals: boolean
): string[] {
  const carName =
    [v.brand?.trim(), v.vehicle_type_name?.trim()].filter(Boolean).join(' ') ||
    v.vehicle_type_name?.trim() ||
    v.vehicle_label ||
    '-';

  const specParts: string[] = [];
  if (v.model?.trim()) specParts.push(v.model.trim());
  if (v.model_year) {
    const yearDisplay = v.model_year < 2400 ? v.model_year + 543 : v.model_year;
    specParts.push(`ปี ${yearDisplay}`);
  }
  if (v.engine_cc) {
    specParts.push(`${v.engine_cc.toLocaleString('en-US')} ซีซี`);
  }
  const specText = specParts.length > 0 ? specParts.join(' / ') : '-';

  const plateText =
    [v.license_plate?.trim(), v.province?.trim()].filter(Boolean).join(' ') ||
    v.vehicle_label ||
    '-';

  const orgParts = [
    v.department_name?.trim() || v.office_name?.trim(),
    v.division_name?.trim(),
  ].filter(Boolean);
  const orgText = orgParts.length > 0 ? orgParts.join(' ') : '-';

  return [
    toThaiDigits(seq, useThaiNumerals),
    toThaiDigits(carName, useThaiNumerals),
    toThaiDigits(specText, useThaiNumerals),
    toThaiDigits(plateText, useThaiNumerals),
    toThaiDigits(orgText, useThaiNumerals),
    formatPriceText(v.price, useThaiNumerals),
    formatThaiDateShort(v.acquisition_date, useThaiNumerals),
    formatThaiDateShort(v.disposal_date, useThaiNumerals),
    toThaiDigits(v.remarks?.trim() || '-', useThaiNumerals),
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
  ctx.font = `700 72px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(formTag, MARGIN_X + CONTENT_W, MARGIN_TOP);

  // Centered main title
  let y = MARGIN_TOP + 24;
  ctx.font = `700 84px ${PRINT_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.fillText(titleText, A4_LANDSCAPE_WIDTH / 2, y);
  y += 104;

  // Centered subtitle
  ctx.font = `600 72px ${PRINT_FONT_FAMILY}`;
  ctx.fillText(
    toThaiDigits(`ทะเบียนรถของ ${orgText}`, useThaiNumerals),
    A4_LANDSCAPE_WIDTH / 2,
    y
  );
  y += 96;

  const tableTopY = y;
  const headerH = 164;

  // Subtle header tint for readability while staying official B&W-friendly
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(MARGIN_X, tableTopY, CONTENT_W, headerH);

  // Header horizontal lines
  ctx.strokeStyle = BORDER_COLOR;
  ctx.lineWidth = 3;
  ctx.strokeRect(MARGIN_X, tableTopY, CONTENT_W, headerH);

  // Draw column header labels
  ctx.font = `700 58px ${PRINT_FONT_FAMILY}`;
  let x = MARGIN_X;
  for (const col of FORM12_COLS) {
    const labelLines = wrapCanvasText(ctx, col.label, col.width - 16);
    drawWrappedCellLines(ctx, labelLines, x, tableTopY, col.width, headerH, {
      align: 'center',
      valign: 'middle',
      padX: 8,
      padY: 8,
      lineHeight: 68,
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
  ctx.font = `400 48px ${PRINT_FONT_FAMILY}`;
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
  const lineHeight = 82;
  const padX = 14;
  const padY = 16;

  input.vehicles.forEach((v, idx) => {
    const cells = buildForm12RowCells(v, idx + 1, useThaiNumerals);
    page.ctx.font = `400 ${FORM_BODY_FONT_PX}px ${PRINT_FONT_FAMILY}`;
    const wrappedCols = FORM12_COLS.map((col, cIdx) =>
      wrapCanvasText(page.ctx, cells[cIdx], col.width - padX * 2)
    );
    const maxLines = Math.max(1, ...wrappedCols.map((l) => l.length));
    const rowH = Math.max(114, maxLines * lineHeight + padY * 2);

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
