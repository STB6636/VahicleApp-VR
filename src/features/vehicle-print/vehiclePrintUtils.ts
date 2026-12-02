import { formatThaiDate } from '@/lib/thaiDate';

export const A4_PORTRAIT_WIDTH = 2480;
export const A4_PORTRAIT_HEIGHT = 3508;
export const A4_LANDSCAPE_WIDTH = 3508;
export const A4_LANDSCAPE_HEIGHT = 2480;
export const PRINT_FONT_FAMILY = '"Sarabun", sans-serif';
/** Proportional official document body font size at 300 DPI (34px Sarabun). */
export const FORM_BODY_FONT_PX = 34;

const ARABIC_TO_THAI: Record<string, string> = {
  '0': '๐',
  '1': '๑',
  '2': '๒',
  '3': '๓',
  '4': '๔',
  '5': '๕',
  '6': '๖',
  '7': '๗',
  '8': '๘',
  '9': '๙',
};

/**
 * Convert ASCII digits (0-9) to Thai numerals (๐-๙) when enabled (default: true).
 */
export function toThaiDigits(value: string | number, enabled = true): string {
  const str = String(value ?? '');
  if (!enabled) return str;
  return str.replace(/[0-9]/g, (d) => ARABIC_TO_THAI[d] ?? d);
}

/**
 * Split a monetary amount into formatted Baht (with comma separators) and 2-digit Satang.
 * Examples:
 * - 4850.5 -> { baht: '4,850', satang: '50' }
 * - 1200   -> { baht: '1,200', satang: '00' }
 * - null   -> { baht: '-', satang: '-' }
 */
export function splitBahtSatang(
  amount: number | null | undefined
): { baht: string; satang: string } {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return { baht: '-', satang: '-' };
  }
  const isNeg = amount < 0;
  const totalSatang = Math.round(Math.abs(amount) * 100);
  const bahtInt = Math.floor(totalSatang / 100);
  const satangInt = totalSatang % 100;
  const formattedBaht = `${isNeg ? '-' : ''}${bahtInt.toLocaleString('en-US')}`;
  const formattedSatang = String(satangInt).padStart(2, '0');
  return { baht: formattedBaht, satang: formattedSatang };
}

/**
 * Ensure Google Font Sarabun is loaded before drawing onto 300 DPI HTML5 Canvas.
 */
export async function ensureSarabunLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document) || !document.fonts) {
    return;
  }
  try {
    await Promise.allSettled([
      document.fonts.load('400 28px Sarabun'),
      document.fonts.load('600 28px Sarabun'),
      document.fonts.load('700 28px Sarabun'),
      document.fonts.load(`400 ${FORM_BODY_FONT_PX}px Sarabun`),
      document.fonts.load(`600 ${FORM_BODY_FONT_PX}px Sarabun`),
      document.fonts.load(`700 ${FORM_BODY_FONT_PX}px Sarabun`),
    ]);
    await document.fonts.ready;
  } catch {
    // Non-blocking fallback when fonts API is restricted
  }
}

/**
 * Segment a text paragraph into Thai/English wrappable tokens.
 * Uses Intl.Segmenter('th') when supported; falls back to whitespace + character chunks.
 */
function tokenizeForWrap(paragraph: string): string[] {
  const IntlWithSegmenter = Intl as unknown as {
    Segmenter?: new (
      locales?: string | string[],
      options?: { granularity?: 'grapheme' | 'word' | 'sentence' }
    ) => { segment(input: string): Iterable<{ segment: string }> };
  };

  if (typeof IntlWithSegmenter.Segmenter === 'function') {
    try {
      const seg = new IntlWithSegmenter.Segmenter('th', { granularity: 'word' });
      const tokens: string[] = [];
      for (const item of seg.segment(paragraph)) {
        tokens.push(item.segment);
      }
      if (tokens.length > 0) return tokens;
    } catch {
      // Fallback below
    }
  }

  return paragraph.split(/(\s+)/).filter((t) => t.length > 0);
}

/**
 * Wrap text cleanly onto multiple lines within `maxWidth` on a 2D canvas context.
 * Supports Thai (word-segmented without spaces) and English words, plus explicit newlines.
 */
export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const raw = String(text ?? '');
  if (!raw.trim()) return [];
  if (maxWidth <= 0) return [raw.trim()];

  const paragraphs = raw.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) {
      lines.push('');
      continue;
    }

    if (ctx.measureText(trimmedPara).width <= maxWidth) {
      lines.push(trimmedPara);
      continue;
    }

    const tokens = tokenizeForWrap(trimmedPara);
    let current = '';

    for (const token of tokens) {
      const candidate = current ? `${current}${token}` : token.trimStart();
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current.trim()) {
        lines.push(current.trimEnd());
        current = '';
      }

      const cleanToken = token.trimStart();
      if (!cleanToken) continue;

      if (ctx.measureText(cleanToken).width <= maxWidth) {
        current = cleanToken;
        continue;
      }

      // Single token wider than maxWidth: break by character/grapheme
      let chunk = '';
      for (const ch of Array.from(cleanToken)) {
        const nextChunk = `${chunk}${ch}`;
        if (chunk && ctx.measureText(nextChunk).width > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk = nextChunk;
        }
      }
      current = chunk;
    }

    if (current.trim()) {
      lines.push(current.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [raw.trim()];
}

export function formatThaiDateShort(
  iso: string | null | undefined,
  useThaiNumerals = false
): string {
  const formatted = formatThaiDate(iso, 'short');
  if (!formatted) return '-';
  return toThaiDigits(formatted, useThaiNumerals);
}

export function formatThaiDateLong(
  iso: string | null | undefined,
  useThaiNumerals = false
): string {
  const formatted = formatThaiDate(iso, 'long');
  if (!formatted) return '-';
  return toThaiDigits(formatted, useThaiNumerals);
}

export function createPrintCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('ไม่สามารถสร้างบริบท HTML5 Canvas 2D สำหรับพิมพ์เอกสารได้');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'top';
  return { canvas, ctx };
}

export function drawWrappedCellLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  width: number,
  height: number,
  options: {
    align?: 'left' | 'center' | 'right';
    valign?: 'top' | 'middle';
    padX?: number;
    padY?: number;
    lineHeight: number;
    color?: string;
  }
): void {
  if (lines.length === 0) return;
  const align = options.align ?? 'left';
  const valign = options.valign ?? 'top';
  const padX = options.padX ?? 14;
  const padY = options.padY ?? 10;
  const totalTextHeight = lines.length * options.lineHeight;
  const startY =
    valign === 'middle'
      ? y + Math.max(padY, (height - totalTextHeight) / 2)
      : y + padY;

  ctx.save();
  ctx.fillStyle = options.color ?? '#0F172A';
  ctx.textBaseline = 'top';
  ctx.textAlign = align;

  const drawX =
    align === 'center'
      ? x + width / 2
      : align === 'right'
        ? x + width - padX
        : x + padX;

  lines.forEach((line, idx) => {
    ctx.fillText(line, drawX, startY + idx * options.lineHeight);
  });
  ctx.restore();
}
