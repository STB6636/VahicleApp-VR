/**
 * Pure form normalization & validation helpers for Vehicle App.
 */

const THAI_TEXT_REGEX = /[ก-๛]/;

/**
 * Normalizes Thai vehicle license plates to standard hyphen (`-`) format:
 * - `"1กก8888"`, `"1 กก 8888"`, `"1กก 8888"`, `"1กก   8888"`, `"1กก-8888"` -> `"1กก-8888"`
 * - `"กก8888"`, `"กก 8888"`, `"กก-8888"`, `"อขท 888"` -> `"กก-8888"`, `"อขท-888"`
 * - `"70 1234"`, `"70 - 1234"`, `"70-1234"` -> `"70-1234"`
 * - `""` -> `""`
 */
export function normalizeThaiLicensePlate(raw: string): string {
  if (!raw) return '';
  let s = raw.trim().replace(/\s+/g, ' ');
  if (!s) return '';

  // Collapse whitespace around hyphens (e.g. "70 - 1234" -> "70-1234")
  s = s.replace(/\s*-\s*/g, '-');

  // Remove space between leading digit(s) and Thai letters (e.g. "1 กก 8888" -> "1กก 8888")
  s = s.replace(/^(\d+)\s+([ก-๛]+)/, '$1$2');

  // Replace space between prefix (digits+Thai, Thai, or digits) and trailing digits with "-"
  s = s.replace(/^(\d*[ก-๛]+|\d+)\s+(\d+)$/, '$1-$2');

  // Insert "-" when Thai letters directly touch trailing digits without separator
  s = s.replace(/^(\d*[ก-๛]+)(\d+)$/, '$1-$2');

  return s;
}

/**
 * Returns true if the input contains any Thai script characters.
 */
export function containsThaiText(raw: string): boolean {
  return THAI_TEXT_REGEX.test(raw || '');
}

/**
 * Trims, collapses internal whitespace, and uppercases English text (e.g. brand / model).
 */
export function normalizeEnglishUpper(raw: string): string {
  return (raw || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Strips all non-digit characters from an asset code and clamps to max 25 digits.
 */
export function stripAssetCodeDigits(raw: string): string {
  return (raw || '').replace(/\D/g, '').slice(0, 25);
}

/**
 * Formats an asset code progressively as `xxxx-xxxxxxxx-xxxxxxxx-xxxxx` (4-8-8-5, max 25 digits).
 * Example: `"2569151001000501150800001"` -> `"2569-15100100-05011508-00001"`
 */
export function formatAssetCodeDisplay(raw: string | null | undefined): string {
  const digits = stripAssetCodeDigits(raw ?? '');
  if (!digits) return '';
  const groups = [
    digits.slice(0, 4),
    digits.slice(4, 12),
    digits.slice(12, 20),
    digits.slice(20, 25),
  ].filter((g) => g.length > 0);
  return groups.join('-');
}

/**
 * Validates an optional 25-digit asset code.
 * Returns `true` if empty/null/undefined (optional) OR stripped digits length === 25.
 */
export function isValidAssetCode(raw: string | null | undefined): boolean {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, '');
  return digits.length === 25;
}
