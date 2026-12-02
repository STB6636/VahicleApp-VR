import type { DriveTestResult, DriveUploadResult } from '@/types/vehicle.types';

export const ALLOWED_ATTACHMENT_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const;

export const ALLOWED_IMAGE_MIMES = [
  'image/jpeg',
  'image/png',
] as const;

/** Must stay aligned with `MAX_BYTES = 15 * 1024 * 1024` in `docs/gas-drive-bridge/Code.gs`. */
export const MAX_DRIVE_BRIDGE_FILE_MB = 15;

/** Matches Portal SSO `SettingsGoogleDriveTab.tsx` strict Google Apps Script Web App `/exec` URL format. */
export const GAS_EXEC_URL_REGEX = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/i;

export function isValidGasExecUrl(url: string | null | undefined): boolean {
  return GAS_EXEC_URL_REGEX.test(String(url || '').trim());
}

/**
 * Normalizes a configured `max_file_mb` setting into the valid GAS Drive Bridge range [1, 15].
 * Guards against empty strings, NaN, and non-finite numbers so file-size checks can never be bypassed.
 */
export function clampMaxFileMb(raw: unknown, fallback = 10): number {
  const safeFallback = Number.isFinite(fallback)
    ? Math.min(MAX_DRIVE_BRIDGE_FILE_MB, Math.max(1, fallback))
    : 10;
  if (raw === null || raw === undefined) return safeFallback;
  if (typeof raw === 'string' && raw.trim() === '') return safeFallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return safeFallback;
  return Math.min(MAX_DRIVE_BRIDGE_FILE_MB, Math.max(1, parsed));
}

/**
 * Extracts a Google Drive File/Folder ID from either a full Google Drive URL
 * or a raw Drive ID string.
 */
export function extractGoogleDriveId(input: string | null | undefined): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const folderMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];
  const fileMatch = raw.match(/\/(?:file\/)?d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return fileMatch[1];
  const paramMatch = raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (paramMatch) return paramMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(raw)) return raw;
  return '';
}

/**
 * Sanitizes a Google Drive subfolder segment name:
 * - Converts `/` to `-` so Thai vessel license numbers (e.g. `กท.1234/2569`) stay readable (`กท.1234-2569`).
 * - Strips illegal filesystem/Drive characters `\ : * ? " < > |`, collapses whitespace, trims to <= 100 chars.
 */
export function sanitizeDriveFolderSegment(raw: string | null | undefined): string {
  const cleaned = String(raw || '')
    .replace(/\//g, '-')
    .replace(/[\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 100 ? cleaned.slice(0, 100).trim() : cleaned;
}

/**
 * Formats recording date as Drive-safe Thai Buddhist Era `DD-MM-BBBB` in `Asia/Bangkok`
 * (e.g. `30-11-2569`). Accepts a Date object or ISO `YYYY-MM-DD` string.
 */
export function formatBangkokRecordDateFolder(dateInput?: Date | string | null): string {
  if (typeof dateInput === 'string') {
    const isoMatch = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const yearCe = Number(isoMatch[1]);
      const yearBe = yearCe > 2400 ? yearCe : yearCe + 543;
      return `${isoMatch[3]}-${isoMatch[2]}-${yearBe}`;
    }
  }

  const date = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(date);
  const dd = parts.find((p) => p.type === 'day')?.value ?? '01';
  const mm = parts.find((p) => p.type === 'month')?.value ?? '01';
  const yyyy = Number(parts.find((p) => p.type === 'year')?.value ?? date.getFullYear());
  const yearBe = yyyy > 2400 ? yyyy : yyyy + 543;
  return `${dd}-${mm}-${yearBe}`;
}

/**
 * Builds the 2-level Google Drive subfolder path:
 *   Layer 1: ทะเบียนรถ / หมายเลขใบอนุญาต (sanitized)
 *   Layer 2: วันเดือนปี ที่บันทึกข้อมูล (`DD-MM-BBBB` เวลาไทย)
 */
export function buildVehicleSubFolderPath(params: {
  level1: string | null | undefined;
  recordDate?: Date | string | null;
}): [string, string] {
  const layer1 = sanitizeDriveFolderSegment(params.level1) || 'ไม่ระบุทะเบียน';
  const layer2 = formatBangkokRecordDateFolder(params.recordDate);
  return [layer1, layer2];
}

export function validateAttachmentFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
  maxFileMb = 10
): { valid: boolean; error?: string } {
  const mime = String(file.type || '').toLowerCase();
  if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(mime)) {
    return {
      valid: false,
      error: 'รองรับเฉพาะไฟล์ PDF, JPG และ PNG เท่านั้น',
    };
  }
  const effectiveMaxMb = clampMaxFileMb(maxFileMb, 10);
  const limitBytes = effectiveMaxMb * 1024 * 1024;
  if (file.size > limitBytes) {
    return {
      valid: false,
      error: `ขนาดไฟล์เกินกำหนด (สูงสุด ${effectiveMaxMb} MB)`,
    };
  }
  return { valid: true };
}

export function validateImageFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
  maxFileMb = 10
): { valid: boolean; error?: string } {
  const mime = String(file.type || '').toLowerCase();
  if (!(ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)) {
    return {
      valid: false,
      error: 'รองรับเฉพาะไฟล์รูปภาพ JPG และ PNG เท่านั้น',
    };
  }
  const effectiveMaxMb = clampMaxFileMb(maxFileMb, 10);
  const limitBytes = effectiveMaxMb * 1024 * 1024;
  if (file.size > limitBytes) {
    return {
      valid: false,
      error: `ขนาดไฟล์รูปภาพเกินกำหนด (สูงสุด ${effectiveMaxMb} MB)`,
    };
  }
  return { valid: true };
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',').pop() || '' : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ที่เลือกได้'));
    reader.readAsDataURL(file);
  });
}

function isBridgeSuccess(json: Record<string, unknown> | null): boolean {
  if (!json) return false;
  return json.ok === true || json.success === true;
}

interface ParsedGasResponse {
  ok: boolean;
  status: number;
  isJson: boolean;
  isHtml: boolean;
  json: Record<string, unknown> | null;
}

async function parseGasResponse(res: Response): Promise<ParsedGasResponse> {
  const text = await res.text().catch(() => '');
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: res.ok, status: res.status, isJson: false, isHtml: false, json: null };
  }
  if (trimmed.startsWith('<')) {
    return { ok: res.ok, status: res.status, isJson: false, isHtml: true, json: null };
  }
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, isJson: true, isHtml: false, json: parsed };
  } catch {
    return { ok: res.ok, status: res.status, isJson: false, isHtml: false, json: null };
  }
}

export function formatDriveBridgeFetchError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const isNetworkOrCors = /failed to fetch|networkerror|load failed|cors/i.test(raw);
  if (isNetworkOrCors) {
    return (
      'ไม่สามารถเชื่อมต่อ Google Apps Script Web App ได้ (Failed to fetch / CORS) — กรุณาตรวจสอบ 4 ข้อ: ' +
      '(1) คัดลอกลิงก์ /exec ของ Deployment ล่าสุดถูกต้องครบทุกตัวอักษร ' +
      '(2) Deploy ด้วยโค้ด Code.gs v2.1.0 หรือ DriveStorageBridge.gs v2.8.0 (ต้องมีฟังก์ชัน doGet) ' +
      '(3) ตั้งค่า Who has access เป็น "Anyone" (ทุกคน) ' +
      '(4) กด Authorize สิทธิ์ DriveApp ใน Apps Script Editor เรียบร้อยแล้ว'
    );
  }
  return raw || 'ไม่สามารถติดต่อ Google Apps Script Web App ได้';
}

export const driveBridgeService = {
  /**
   * Verifies GAS Web App `/exec` reachability.
   * Primary: `GET ?action=verify&mode=ping` (Portal SSO v2.7+/v2.8+ & Code.gs v2.0+/v2.1+).
   * Fallback: `POST { action: 'ping' }` ONLY when GET fails at transport/CORS/HTML/404/405 layer.
   */
  async verifyBridgePing(bridgeUrl: string): Promise<DriveTestResult> {
    const trimmed = bridgeUrl.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: 'กรุณาระบุลิงก์ Google Apps Script Web App (ลงท้ายด้วย /exec)',
      };
    }
    if (!isValidGasExecUrl(trimmed)) {
      return {
        ok: false,
        message: 'รูปแบบลิงก์ไม่ถูกต้อง ต้องขึ้นต้นด้วย https://script.google.com/macros/s/... และลงท้ายด้วย /exec',
      };
    }

    let getFailedTransport = false;
    let lastError: unknown = null;

    // 1. Primary GET ping
    try {
      const sep = trimmed.includes('?') ? '&' : '?';
      const res = await fetch(`${trimmed}${sep}action=verify&mode=ping`, { method: 'GET' });
      const parsed = await parseGasResponse(res);

      if (parsed.ok && isBridgeSuccess(parsed.json)) {
        const ver = parsed.json?.version ? ` (v${String(parsed.json.version)})` : '';
        return {
          ok: true,
          message: String(parsed.json?.message || `เชื่อมต่อ Google Apps Script Web App สำเร็จ${ver}`),
        };
      }

      // Portal SSO v2.5.0 compatibility (responds with JSON complaining about missing folderId on ping)
      if (parsed.isJson && /folderId/i.test(String(parsed.json?.message || ''))) {
        return {
          ok: true,
          message: 'เชื่อมต่อ Google Apps Script Web App สำเร็จ (รองรับ v2.5+ — แนะนำอัปเกรดเป็น v2.1.0 / v2.8.0)',
        };
      }

      if (parsed.isJson && parsed.json && parsed.status !== 404 && parsed.status !== 405) {
        return {
          ok: false,
          message: String(
            parsed.json.error || parsed.json.message || `เชื่อมต่อ GAS Web App ไม่สำเร็จ (${parsed.status})`
          ),
        };
      }

      getFailedTransport = true;
    } catch (err) {
      getFailedTransport = true;
      lastError = err;
    }

    // 2. Fallback POST ping ONLY when GET hit CORS/HTML/404/405 (e.g. legacy v1.0 Code.gs without doGet)
    if (getFailedTransport) {
      try {
        const postRes = await fetch(trimmed, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'ping' }),
        });
        const parsed = await parseGasResponse(postRes);

        if (parsed.ok && isBridgeSuccess(parsed.json)) {
          const ver = parsed.json?.version ? ` (v${String(parsed.json.version)})` : '';
          return {
            ok: true,
            message: String(parsed.json?.message || `เชื่อมต่อ Google Apps Script Web App สำเร็จ${ver}`),
          };
        }

        // Legacy v1.0 Code.gs returns JSON `Unsupported action: ping` — confirms script IS reachable!
        if (parsed.isJson && /Unsupported action:\s*ping/i.test(String(parsed.json?.error || ''))) {
          return {
            ok: true,
            message:
              'เชื่อมต่อ GAS Web App ได้แล้ว (ตรวจพบสคริปต์ v1.0 เดิม — แนะนำอัปเดตเป็น Code.gs v2.1.0 เพื่อรองรับซับโฟลเดอร์ 2 ชั้น)',
          };
        }

        if (parsed.isJson && parsed.json) {
          return {
            ok: false,
            message: String(parsed.json.error || parsed.json.message || `เชื่อมต่อไม่สำเร็จ (${parsed.status})`),
          };
        }

        return {
          ok: false,
          message:
            'GAS Web App ตอบกลับเป็นหน้า HTML (ไม่ใช่ JSON) — กรุณาตรวจสอบว่า Deploy ถูกต้อง ตั้ง Who has access เป็น "Anyone" และ Authorize DriveApp แล้ว',
        };
      } catch (postErr) {
        return {
          ok: false,
          message: formatDriveBridgeFetchError(postErr || lastError),
        };
      }
    }

    return { ok: false, message: formatDriveBridgeFetchError(lastError) };
  },

  /**
   * Uploads an attachment into 2-level subfolders:
   *   Root Folder -> Layer 1 (ทะเบียนรถ / หมายเลขใบอนุญาต) -> Layer 2 (วันเดือนปี พ.ศ. DD-MM-BBBB) -> File
   * Dual-protocol payload works seamlessly with BOTH Vehicle App Code.gs v2.1.0 and Portal SSO DriveStorageBridge.gs v2.8.0.
   */
  async uploadFile(params: {
    bridgeUrl: string;
    folderIdOrUrl: string;
    vehicleCode: string;
    vehicleLabel: string;
    level1FolderLabel?: string | null;
    recordDate?: Date | string | null;
    existingFolderId?: string | null;
    targetType: 'activity' | 'vessel_license' | 'vehicle_photo';
    file: File;
    maxFileMb?: number;
  }): Promise<DriveUploadResult> {
    const bridgeUrl = params.bridgeUrl.trim();
    if (!bridgeUrl) {
      throw new Error('ยังไม่ได้ตั้งค่าลิงก์ Google Apps Script Web App (/exec) ในหน้าตั้งค่าระบบ');
    }
    if (!isValidGasExecUrl(bridgeUrl)) {
      throw new Error('ลิงก์ Google Apps Script Web App ไม่ถูกต้อง (ต้องลงท้ายด้วย /exec)');
    }

    const folderId = extractGoogleDriveId(params.folderIdOrUrl);
    if (!folderId) {
      throw new Error('ยังไม่ได้ตั้งค่า Google Drive Folder ID/URL ที่ถูกต้องในหน้าตั้งค่าระบบ');
    }

    const isPhotoUpload = params.targetType === 'vehicle_photo';
    const check = isPhotoUpload
      ? validateImageFile(params.file, params.maxFileMb ?? 10)
      : validateAttachmentFile(params.file, params.maxFileMb ?? 10);
    if (!check.valid) {
      throw new Error(check.error || 'ไฟล์ไม่ถูกต้อง');
    }

    const base64Data = await readFileAsBase64(params.file);
    const subFolderPath = buildVehicleSubFolderPath({
      level1: params.level1FolderLabel || params.vehicleLabel || params.vehicleCode,
      recordDate: params.recordDate,
    });

    const buildPayload = (actionName: 'upload' | 'uploadFile') =>
      JSON.stringify({
        action: actionName,
        targetType: params.targetType,
        category: isPhotoUpload ? 'image' : 'document',
        // Always resolve 2-level path from Root Folder (never reuse stale Level-2 date folder ID)
        folderId,
        rootFolderId: folderId,
        existingFolderId: '',
        subFolderPath,
        subFolderName: subFolderPath.join(' - '),
        vehicleCode: params.vehicleCode,
        vehicleLabel: params.vehicleLabel,
        // Dual-protocol keys: Portal SSO (`base64`, `filename`) + Vehicle App (`base64Data`, `base64DataUrl`, `fileName`)
        filename: params.file.name,
        fileName: params.file.name,
        mimeType: params.file.type,
        base64: base64Data,
        base64Data,
        base64DataUrl: `data:${params.file.type};base64,${base64Data}`,
      });

    let res: Response;
    try {
      res = await fetch(bridgeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: buildPayload('upload'),
      });
    } catch (err) {
      throw new Error(formatDriveBridgeFetchError(err));
    }

    let parsed = await parseGasResponse(res);

    // Retry once with legacy `uploadFile` action if a v1.0 Code.gs rejected `upload`
    if (parsed.isJson && /Unsupported action:\s*upload/i.test(String(parsed.json?.error || ''))) {
      try {
        res = await fetch(bridgeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: buildPayload('uploadFile'),
        });
        parsed = await parseGasResponse(res);
      } catch (err) {
        throw new Error(formatDriveBridgeFetchError(err));
      }
    }

    const json = parsed.json;
    const url = String(json?.url || json?.viewUrl || json?.webViewLink || '');

    if (!parsed.ok || !isBridgeSuccess(json) || !url) {
      throw new Error(
        String(
          json?.error ||
            json?.message ||
            (parsed.isHtml
              ? 'GAS Web App ตอบกลับเป็นหน้า HTML กรุณาตรวจสอบสิทธิ์ Anyone และ Authorize DriveApp'
              : `อัปโหลดไฟล์ไปยัง Google Drive ไม่สำเร็จ (${parsed.status})`)
        )
      );
    }

    return {
      url,
      // Do NOT fall back to root `folderId` if remote bridge omitted subfolder ID
      folderId: String(json?.folderId || ''),
      fileName: String(json?.fileName || params.file.name),
    };
  },

  /**
   * Tests access to a Google Drive folder via the configured GAS Web App.
   * Primary: `GET ?action=verify&folderId=...`.
   * Fallback: `POST { action: 'testFolder', folderId }` ONLY when GET fails at transport/CORS/HTML/404/405 layer
   * (NEVER overwrites a real JSON error from GET such as invalid/inaccessible folder ID!).
   */
  async testFolderLink(params: {
    bridgeUrl: string;
    folderIdOrUrl: string;
  }): Promise<DriveTestResult> {
    const bridgeUrl = params.bridgeUrl.trim();
    if (!bridgeUrl) {
      return {
        ok: false,
        message: 'กรุณาระบุลิงก์ Google Apps Script Web App (/exec) ก่อนตรวจสอบโฟลเดอร์',
      };
    }
    if (!isValidGasExecUrl(bridgeUrl)) {
      return {
        ok: false,
        message: 'รูปแบบลิงก์ GAS Web App ไม่ถูกต้อง (ต้องลงท้ายด้วย /exec)',
      };
    }

    const folderId = extractGoogleDriveId(params.folderIdOrUrl);
    if (!folderId) {
      return {
        ok: false,
        message: 'รูปแบบ Google Drive Folder ID หรือลิงก์ไม่ถูกต้อง',
      };
    }

    let getFailedTransport = false;
    let lastError: unknown = null;

    // 1. Primary GET folder verification
    try {
      const sep = bridgeUrl.includes('?') ? '&' : '?';
      const getRes = await fetch(
        `${bridgeUrl}${sep}action=verify&folderId=${encodeURIComponent(folderId)}`,
        { method: 'GET' }
      );
      const parsed = await parseGasResponse(getRes);

      if (parsed.ok && isBridgeSuccess(parsed.json)) {
        const folderName = String(parsed.json?.folderName || parsed.json?.name || '');
        return {
          ok: true,
          folderName: folderName || undefined,
          folderId: String(parsed.json?.folderId || folderId),
          message: String(
            parsed.json?.message ||
              (folderName ? `เชื่อมต่อโฟลเดอร์ "${folderName}" สำเร็จ` : `เชื่อมต่อโฟลเดอร์ (${folderId}) สำเร็จ`)
          ),
        };
      }

      // CRITICAL: Return structured JSON error from GET immediately — NEVER mask it with POST!
      if (parsed.isJson && parsed.json && parsed.status !== 404 && parsed.status !== 405) {
        return {
          ok: false,
          message: String(
            parsed.json.error ||
              parsed.json.message ||
              `ไม่สามารถเข้าถึงโฟลเดอร์ Google Drive ได้ (${parsed.status})`
          ),
        };
      }

      getFailedTransport = true;
    } catch (err) {
      getFailedTransport = true;
      lastError = err;
    }

    // 2. Fallback POST action=testFolder ONLY when GET failed transport/CORS/HTML/404/405
    if (getFailedTransport) {
      try {
        const postRes = await fetch(bridgeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            action: 'testFolder',
            folderId,
          }),
        });
        const parsed = await parseGasResponse(postRes);

        if (parsed.ok && isBridgeSuccess(parsed.json)) {
          const folderName = String(parsed.json?.folderName || '');
          return {
            ok: true,
            folderName: folderName || undefined,
            folderId: String(parsed.json?.folderId || folderId),
            message: String(
              parsed.json?.message || `เชื่อมต่อโฟลเดอร์ "${folderName || folderId}" สำเร็จ`
            ),
          };
        }

        if (parsed.isJson && parsed.json) {
          return {
            ok: false,
            message: String(
              parsed.json.error ||
                parsed.json.message ||
                `เชื่อมต่อโฟลเดอร์ Google Drive ไม่สำเร็จ (${parsed.status})`
            ),
          };
        }

        return {
          ok: false,
          message:
            'GAS Web App ตอบกลับเป็นหน้า HTML — กรุณาตรวจสอบว่าตั้งค่า Who has access เป็น "Anyone" และ Authorize DriveApp แล้ว',
        };
      } catch (postErr) {
        return {
          ok: false,
          message: formatDriveBridgeFetchError(postErr || lastError),
        };
      }
    }

    return { ok: false, message: formatDriveBridgeFetchError(lastError) };
  },
};
