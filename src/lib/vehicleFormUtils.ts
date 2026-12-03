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

/**
 * Resolves the canonical ordered list of photo URLs for a vehicle.
 *
 * Precedence rule:
 * - Starts from `v.photo_urls` (when it is an array), trimming non-empty strings
 *   and deduplicating while preserving order.
 * - If the cleaned `photo_urls` list is non-empty, it is treated as the source of
 *   truth (do NOT re-inject `photo_url`, because the user may have intentionally
 *   deleted the previous primary photo).
 * - Only falls back to `[v.photo_url.trim()]` when `photo_urls` is missing, null,
 *   or empty AND `v.photo_url` is a non-empty string.
 */
export function resolveVehiclePhotoUrls(
  v: { photo_urls?: string[] | null; photo_url?: string | null } | null | undefined
): string[] {
  const rawList = Array.isArray(v?.photo_urls) ? v.photo_urls : [];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const item of rawList) {
    const trimmed = typeof item === 'string' ? item.trim() : '';
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
  }

  if (cleaned.length > 0) {
    return cleaned;
  }

  const fallback = typeof v?.photo_url === 'string' ? v.photo_url.trim() : '';
  return fallback ? [fallback] : [];
}

export interface VehicleEditModalTitleInput {
  asset_group?: string | null;
  asset_category?: string | null;
  is_vessel?: boolean | null;
  license_plate?: string | null;
  province?: string | null;
  vessel_name?: string | null;
  asset_name?: string | null;
  vehicle_code?: string | null;
}

/**
 * Formats the edit-vehicle modal title according to asset group:
 * - VESSEL: `แก้ไขยานพาหนะ (${vessel_name || vehicle_code || ''})`
 * - OTHER:  `แก้ไขยานพาหนะ (${asset_name || vehicle_code || ''})`
 * - Default (VEHICLE/CAR): `แก้ไขยานพาหนะ (${[license_plate, province].join(' ') || vehicle_code || ''})`
 */
export function formatVehicleEditModalTitle(v: VehicleEditModalTitleInput): string {
  const group = (
    v?.asset_group?.trim() ||
    v?.asset_category?.trim() ||
    (v?.is_vessel ? 'VESSEL' : '')
  ).toUpperCase();
  const code = v?.vehicle_code?.trim() || '';

  if (group === 'VESSEL') {
    return `แก้ไขยานพาหนะ (${v?.vessel_name?.trim() || code})`;
  }
  if (group === 'OTHER') {
    return `แก้ไขยานพาหนะ (${v?.asset_name?.trim() || code})`;
  }

  const label = [v?.license_plate?.trim(), v?.province?.trim()].filter(Boolean).join(' ');
  return `แก้ไขยานพาหนะ (${label || code})`;
}

export interface ConsolidatedOrgInput {
  division_name?: string | null;
  department_name?: string | null;
  office_name?: string | null;
}

/**
 * Formats an organization path in canonical bottom-up order:
 * `[division_name, department_name, office_name]` (กลุ่มงาน [ถ้ามี] + ส่วน/ฝ่าย + สำนักงาน/กอง).
 * Trims empty values, deduplicates identical segments while preserving order,
 * and returns `fallback` (`'-'`) when all segments are empty.
 */
export function formatConsolidatedOrg(
  v: ConsolidatedOrgInput | null | undefined,
  separator = ' · ',
  fallback = '-'
): string {
  const rawSegments = [v?.division_name, v?.department_name, v?.office_name];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const seg of rawSegments) {
    const trimmed = typeof seg === 'string' ? seg.trim() : '';
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      cleaned.push(trimmed);
    }
  }

  return cleaned.length > 0 ? cleaned.join(separator) : fallback;
}
