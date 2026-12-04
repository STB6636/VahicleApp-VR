export type SuggestionNormalizeMode = 'thai' | 'english-upper';

export interface DedupeSuggestionsOptions {
  mode?: SuggestionNormalizeMode;
  locale?: string;
  priorityItems?: string[];
}

/**
 * Normalizes suggestion text by applying Unicode NFC normalization, trimming,
 * collapsing internal whitespace runs to a single space, and uppercasing when
 * `mode === 'english-upper'`.
 */
export function normalizeSuggestionText(
  raw: string | null | undefined,
  mode: SuggestionNormalizeMode = 'thai'
): string {
  const cleaned = String(raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  return mode === 'english-upper' ? cleaned.toUpperCase() : cleaned;
}

/**
 * Normalizes, removes empty entries, deduplicates case-insensitively, keeps
 * `priorityItems` at the top in their exact given order, and sorts remaining
 * entries with locale-aware ordering.
 */
export function dedupeSuggestions(
  values: Array<string | null | undefined>,
  options?: DedupeSuggestionsOptions
): string[] {
  const mode: SuggestionNormalizeMode = options?.mode ?? 'thai';
  const locale = options?.locale ?? (mode === 'english-upper' ? 'en' : 'th');
  const seen = new Set<string>();
  const priorityResult: string[] = [];

  if (options?.priorityItems?.length) {
    for (const item of options.priorityItems) {
      const normalized = normalizeSuggestionText(item, mode);
      if (!normalized) continue;
      const key = normalized.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      priorityResult.push(normalized);
    }
  }

  const remaining: string[] = [];
  for (const item of values) {
    const normalized = normalizeSuggestionText(item, mode);
    if (!normalized) continue;
    const key = normalized.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    remaining.push(normalized);
  }

  remaining.sort((a, b) => a.localeCompare(b, locale));
  return [...priorityResult, ...remaining];
}

/**
 * Groups normalized `'english-upper'` models under each normalized `'english-upper'`
 * brand (deduplicated & sorted), and also returns deduplicated & sorted `allModels`.
 */
export function buildModelsByBrand(
  vehicles: Array<{ brand?: string | null; model?: string | null }>
): { modelsByBrand: Record<string, string[]>; allModels: string[] } {
  const groupedRaw = new Map<string, string[]>();
  const allModelsRaw: string[] = [];

  for (const vehicle of vehicles) {
    const model = normalizeSuggestionText(vehicle.model, 'english-upper');
    if (!model) continue;

    allModelsRaw.push(model);

    const brand = normalizeSuggestionText(vehicle.brand, 'english-upper');
    if (!brand) continue;

    const existing = groupedRaw.get(brand);
    if (existing) {
      existing.push(model);
    } else {
      groupedRaw.set(brand, [model]);
    }
  }

  const modelsByBrand: Record<string, string[]> = {};
  for (const [brand, models] of groupedRaw.entries()) {
    modelsByBrand[brand] = dedupeSuggestions(models, { mode: 'english-upper' });
  }

  const allModels = dedupeSuggestions(allModelsRaw, { mode: 'english-upper' });

  return { modelsByBrand, allModels };
}

/**
 * Computes bounded Levenshtein edit distance between `a` and `b`.
 * Returns `maxDist + 1` early if the minimum possible edit distance exceeds `maxDist`.
 */
function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;

  if (Math.abs(lenA - lenB) > maxDist) {
    return maxDist + 1;
  }
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j++) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) {
      return maxDist + 1;
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB];
}

/**
 * Finds the closest near-duplicate candidate for `input` using bounded Levenshtein distance.
 * Returns `null` when `input` is empty, shorter than 4 characters, or already matches
 * an existing candidate exactly (case-insensitively).
 */
export function findNearDuplicate(
  input: string,
  candidates: string[],
  mode: SuggestionNormalizeMode = 'english-upper'
): string | null {
  const normalizedInput = normalizeSuggestionText(input, mode);
  if (!normalizedInput || normalizedInput.length < 4) {
    return null;
  }

  const inputKey = normalizedInput.toLocaleLowerCase();
  const maxDist = normalizedInput.length >= 6 ? 2 : 1;

  let bestCandidate: string | null = null;
  let bestDist = maxDist + 1;

  for (const rawCandidate of candidates) {
    const normalizedCandidate = normalizeSuggestionText(rawCandidate, mode);
    if (!normalizedCandidate) continue;

    const candKey = normalizedCandidate.toLocaleLowerCase();
    if (candKey === inputKey) {
      return null;
    }

    const dist = boundedLevenshtein(inputKey, candKey, maxDist);
    if (dist > 0 && dist <= maxDist && dist < bestDist) {
      bestDist = dist;
      bestCandidate = normalizedCandidate;
    }
  }

  return bestCandidate;
}
