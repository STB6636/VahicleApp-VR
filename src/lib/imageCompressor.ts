/**
 * Client-side vehicle image validator & JPEG compressor.
 * Uses only native browser Canvas / ImageBitmap APIs (zero external dependencies).
 */

export const MAX_ORIGINAL_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;
export const MAX_IMAGE_EDGE_PX = 1920;
export const TARGET_COMPRESSED_BYTES = 1.5 * 1024 * 1024; // 1.5 MB

const JPEG_QUALITY_STEPS = [0.88, 0.82, 0.76] as const;

export interface CompressedVehicleImageResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  width: number;
  height: number;
}

/**
 * Validates that a vehicle photo file is JPG/PNG and does not exceed 10 MB.
 * Returns a clear Thai error message if invalid, or `null` if valid.
 */
export function validateVehicleImageFile(file: File): string | null {
  if (!file) {
    return 'ไม่พบไฟล์รูปภาพที่เลือก';
  }
  const mime = String(file.type || '').toLowerCase();
  if (!(ALLOWED_IMAGE_TYPES as readonly string[]).includes(mime)) {
    return 'รองรับเฉพาะไฟล์รูปภาพ JPG และ PNG เท่านั้น';
  }
  if (file.size <= 0) {
    return 'ไฟล์รูปภาพว่างเปล่าหรือไม่สมบูรณ์';
  }
  if (file.size > MAX_ORIGINAL_IMAGE_BYTES) {
    return 'ขนาดไฟล์รูปภาพเกินกำหนด (สูงสุด 10 MB)';
  }
  return null;
}

interface DecodedImageSource {
  drawable: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function loadImageViaHtmlElement(file: File): Promise<DecodedImageSource> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์รูปภาพได้'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    return {
      drawable: img,
      width,
      height,
      // Revoke only after canvas drawImage completes (prevents WebKit/Safari decode failures)
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

async function decodeImageExifSafely(file: File): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        drawable: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === 'function') bitmap.close();
        },
      };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          drawable: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            if (typeof bitmap.close === 'function') bitmap.close();
          },
        };
      } catch {
        // Fall through to HTMLImageElement fallback
      }
    }
  }

  return loadImageViaHtmlElement(file);
}

function encodeCanvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('ไม่สามารถบีบอัดไฟล์รูปภาพได้'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function toJpegFileName(originalName: string): string {
  const trimmed = String(originalName || '').trim();
  if (!trimmed) return 'vehicle-photo.jpg';
  const withoutExt = trimmed.replace(/\.(png|jpe?g)$/i, '').replace(/\.+$/, '').trim();
  return `${withoutExt || 'vehicle-photo'}.jpg`;
}

/**
 * Validates, EXIF-safely decodes, resizes (max edge 1920px, no upscaling),
 * flattens transparency onto white (#FFFFFF), and compresses to JPEG
 * stepping quality 0.88 -> 0.82 -> 0.76 until <= 1.5 MB.
 */
export async function compressVehicleImage(file: File): Promise<CompressedVehicleImageResult> {
  const validationError = validateVehicleImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const decoded = await decodeImageExifSafely(file);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const srcWidth = decoded.width;
    const srcHeight = decoded.height;
    if (srcWidth <= 0 || srcHeight <= 0) {
      throw new Error('ไม่สามารถอ่านขนาดของไฟล์รูปภาพได้');
    }

    const maxEdge = Math.max(srcWidth, srcHeight);
    const scale = maxEdge > MAX_IMAGE_EDGE_PX ? MAX_IMAGE_EDGE_PX / maxEdge : 1;
    const width = Math.min(MAX_IMAGE_EDGE_PX, Math.max(1, Math.round(srcWidth * scale)));
    const height = Math.min(MAX_IMAGE_EDGE_PX, Math.max(1, Math.round(srcHeight * scale)));

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('เบราว์เซอร์ไม่รองรับการบีบอัดรูปภาพ (Canvas 2D)');
    }

    // Paint solid white background so transparent PNGs convert cleanly to JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.drawable, 0, 0, width, height);

    let compressedBlob: Blob | null = null;
    for (const quality of JPEG_QUALITY_STEPS) {
      compressedBlob = await encodeCanvasToJpegBlob(canvas, quality);
      if (compressedBlob.size <= TARGET_COMPRESSED_BYTES) {
        break;
      }
    }

    if (!compressedBlob) {
      throw new Error('ไม่สามารถบีบอัดไฟล์รูปภาพได้');
    }

    const outName = toJpegFileName(file.name);
    const compressedFile = new File([compressedBlob], outName, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });

    return {
      file: compressedFile,
      originalSize: file.size,
      compressedSize: compressedFile.size,
      width,
      height,
    };
  } finally {
    decoded.cleanup();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
