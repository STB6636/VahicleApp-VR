import type {
  VehicleActivityRow,
  VehicleEnrichedRow,
  VehicleUsageType,
} from '@/types/vehicle.types';

export const VEHICLE_PRINT_JOB_PREFIX = 'vehicleapp_print_job_';
export const PRINT_JOB_TTL_MS = 60_000;

export interface VehiclesRegistryPrintPayload {
  vehicles: VehicleEnrichedRow[];
  reportHeaderOrg: string;
  reportHeaderSub: string;
  departmentLabel?: string;
  filterSummary?: string;
  preparedByName: string;
  preparedByPosition?: string;
  printedAtIso: string;
}

export interface Form12PrintPayload {
  usageType: VehicleUsageType;
  vehicles: VehicleEnrichedRow[];
  headerOrgText: string;
  departmentName?: string;
  printedAtIso?: string;
}

export interface Form6PrintPayload {
  vehicle: VehicleEnrichedRow;
  activities: VehicleActivityRow[];
  printedAtIso?: string;
}

interface StoredPrintEnvelope<T> {
  createdAt: number;
  expiresAt: number;
  payload: T;
}

// In-memory cache so React 18 StrictMode double-mounts still receive the consumed payload
const consumedJobCache = new Map<string, unknown>();

function generateJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildAppRouteUrl(path: string, params?: Record<string, string | undefined>): string {
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const search = new URLSearchParams();
  if (params) {
    for (const [key, val] of Object.entries(params)) {
      if (val !== undefined && val !== '') {
        search.set(key, val);
      }
    }
  }
  const qs = search.toString();
  return `${base}${cleanPath}${qs ? `?${qs}` : ''}`;
}

/**
 * Remove expired (> 60s) ephemeral print job payloads from localStorage.
 */
export function cleanupExpiredPrintJobs(now = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(VEHICLE_PRINT_JOB_PREFIX)) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        keysToDelete.push(key);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as Partial<StoredPrintEnvelope<unknown>>;
        if (typeof parsed.expiresAt !== 'number' || parsed.expiresAt < now) {
          keysToDelete.push(key);
        }
      } catch {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function savePrintJobPayload<T>(payload: T): string {
  const now = Date.now();
  cleanupExpiredPrintJobs(now);
  const jobId = generateJobId();
  const storageKey = `${VEHICLE_PRINT_JOB_PREFIX}${jobId}`;
  const envelope: StoredPrintEnvelope<T> = {
    createdAt: now,
    expiresAt: now + PRINT_JOB_TTL_MS,
    payload,
  };
  const serialized = JSON.stringify(envelope);

  try {
    window.sessionStorage.setItem(storageKey, serialized);
  } catch {
    // Ignore sessionStorage errors
  }
  try {
    window.localStorage.setItem(storageKey, serialized);
  } catch {
    // Ignore localStorage quota errors
  }

  return jobId;
}

/**
 * Consume an ephemeral print job payload by jobId.
 * Checks in-memory cache (StrictMode-safe), then sessionStorage, then localStorage fallback.
 * Automatically purges expired (> 60s) localStorage keys.
 */
export function consumePrintJobPayload<T>(jobId: string | null | undefined): T | null {
  if (!jobId) return null;
  if (consumedJobCache.has(jobId)) {
    return consumedJobCache.get(jobId) as T;
  }

  const now = Date.now();
  cleanupExpiredPrintJobs(now);

  if (typeof window === 'undefined') return null;
  const storageKey = `${VEHICLE_PRINT_JOB_PREFIX}${jobId}`;

  const tryRead = (storage: Storage): T | null => {
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredPrintEnvelope<T>>;
      if (
        typeof parsed.expiresAt === 'number' &&
        parsed.expiresAt >= now &&
        parsed.payload !== undefined
      ) {
        return parsed.payload;
      }
      storage.removeItem(storageKey);
    } catch {
      // Ignore parse/storage errors
    }
    return null;
  };

  const fromSession = tryRead(window.sessionStorage);
  const fromLocal = fromSession ?? tryRead(window.localStorage);

  if (fromLocal !== null) {
    consumedJobCache.set(jobId, fromLocal);
    // Clean up localStorage immediately once consumed into memory/tab
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore
    }
    return fromLocal;
  }

  return null;
}

/**
 * Open the Vehicle Registry Summary Print Preview (/print/vehicles-registry) in a new tab.
 * Deliberately omits `noopener` so same-origin sessionStorage is cloned to the new tab.
 */
export function openVehiclesRegistryPrintTab(
  payload: VehiclesRegistryPrintPayload
): Window | null {
  const jobId = savePrintJobPayload(payload);
  const url = buildAppRouteUrl('/print/vehicles-registry', { job: jobId });
  return window.open(url, '_blank');
}

/**
 * Open Official Form 1/2 Print Preview (/print/form-12) in a new tab.
 * Deliberately omits `noopener` so same-origin sessionStorage is cloned to the new tab.
 */
export function openForm12PrintTab(payload: Form12PrintPayload): Window | null {
  const jobId = savePrintJobPayload(payload);
  const url = buildAppRouteUrl('/print/form-12', {
    type: payload.usageType,
    job: jobId,
  });
  return window.open(url, '_blank');
}

/**
 * Open Official Form 6 Maintenance Log Print Preview (/print/form-6/:vehicleId) in a new tab.
 * Deliberately omits `noopener` so same-origin sessionStorage is cloned to the new tab.
 */
export function openForm6PrintTab(
  vehicleId: string,
  payload?: Form6PrintPayload
): Window | null {
  const jobId = payload ? savePrintJobPayload(payload) : undefined;
  const url = buildAppRouteUrl(`/print/form-6/${encodeURIComponent(vehicleId)}`, {
    job: jobId,
  });
  return window.open(url, '_blank');
}
