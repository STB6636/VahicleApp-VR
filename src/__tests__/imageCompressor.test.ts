/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOWED_IMAGE_TYPES,
  compressVehicleImage,
  MAX_IMAGE_EDGE_PX,
  MAX_ORIGINAL_IMAGE_BYTES,
  TARGET_COMPRESSED_BYTES,
  validateVehicleImageFile,
} from '@/lib/imageCompressor';

describe('imageCompressor — Client-Side EXIF-Safe Vehicle Photo Compression', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exports expected thresholds and validates MIME type and 10 MB size ceiling', () => {
    expect(ALLOWED_IMAGE_TYPES).toEqual(['image/jpeg', 'image/png']);
    expect(MAX_ORIGINAL_IMAGE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_IMAGE_EDGE_PX).toBe(1920);
    expect(TARGET_COMPRESSED_BYTES).toBe(1.5 * 1024 * 1024);

    const validJpg = new File(['abc'], 'front.jpg', { type: 'image/jpeg' });
    const validPng = new File(['abc'], 'side.png', { type: 'image/png' });
    const invalidPdf = new File(['%PDF'], 'doc.pdf', { type: 'application/pdf' });
    const oversized = new File([new Uint8Array(MAX_ORIGINAL_IMAGE_BYTES + 1)], 'huge.jpg', {
      type: 'image/jpeg',
    });

    expect(validateVehicleImageFile(validJpg)).toBeNull();
    expect(validateVehicleImageFile(validPng)).toBeNull();
    expect(validateVehicleImageFile(invalidPdf)).toBeTruthy();
    expect(validateVehicleImageFile(oversized)).toBeTruthy();
  });

  it('downscales oversized images to 1920px max edge, fills white background, steps JPEG quality, and renames .png to .jpg', async () => {
    const closeSpy = vi.fn();
    const fakeBitmap = { width: 4000, height: 3000, close: closeSpy };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(fakeBitmap));

    const fillRectSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const qualities: number[] = [];

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        const canvas = origCreateElement('canvas');
        vi.spyOn(canvas, 'getContext').mockReturnValue({
          fillStyle: '',
          fillRect: fillRectSpy,
          drawImage: drawImageSpy,
        } as unknown as CanvasRenderingContext2D);
        vi.spyOn(canvas, 'toBlob').mockImplementation((cb, _type, quality) => {
          const q = typeof quality === 'number' ? quality : 0.88;
          qualities.push(q);
          // First attempt (0.88) > 1.5MB, second attempt (0.82) <= 1.5MB
          const size = q > 0.85 ? TARGET_COMPRESSED_BYTES + 100 : 500_000;
          cb(new Blob([new Uint8Array(size)], { type: 'image/jpeg' }));
        });
        return canvas;
      }
      return origCreateElement(tagName);
    });

    const inputFile = new File([new Uint8Array(2048)], 'vehicle-side.png', { type: 'image/png' });
    const result = await compressVehicleImage(inputFile);

    expect(result.width).toBe(1920);
    expect(result.height).toBe(1440);
    expect(result.file.name).toBe('vehicle-side.jpg');
    expect(result.file.type).toBe('image/jpeg');
    expect(qualities).toEqual([0.88, 0.82]);
    expect(fillRectSpy).toHaveBeenCalledWith(0, 0, 1920, 1440);
    expect(drawImageSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('does not upscale images smaller than 1920px and normalizes edge-case filenames', async () => {
    const fakeBitmap = { width: 800, height: 600, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(fakeBitmap));

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        const canvas = origCreateElement('canvas');
        vi.spyOn(canvas, 'getContext').mockReturnValue({
          fillStyle: '',
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        } as unknown as CanvasRenderingContext2D);
        vi.spyOn(canvas, 'toBlob').mockImplementation((cb) => {
          cb(new Blob([new Uint8Array(12000)], { type: 'image/jpeg' }));
        });
        return canvas;
      }
      return origCreateElement(tagName);
    });

    const res1 = await compressVehicleImage(new File(['x'], '.png', { type: 'image/png' }));
    expect(res1.width).toBe(800);
    expect(res1.height).toBe(600);
    expect(res1.file.name).toBe('vehicle-photo.jpg');

    const res2 = await compressVehicleImage(new File(['x'], 'photo.', { type: 'image/jpeg' }));
    expect(res2.file.name).toBe('photo.jpg');
  });
});
