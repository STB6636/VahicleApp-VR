import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { extractGoogleDriveId } from '@/services/driveBridgeService';

export interface VehiclePhotoLightboxProps {
  photos: string[];
  initialIndex: number;
  vehicleTitle: string;
  vehicleSubtitle?: string;
  onClose: () => void;
}

export interface PrintVehiclePhotosOptions {
  photos: string[];
  vehicleTitle: string;
  vehicleSubtitle?: string;
}

/**
 * Returns a full-resolution display URL for a Google Drive photo (or raw URL if not a Drive link).
 */
export function getDrivePhotoDisplayUrl(rawUrl: string, width = 1600): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const fileId = extractGoogleDriveId(trimmed);
  return fileId ? `https://lh3.googleusercontent.com/d/${fileId}=w${width}` : trimmed;
}

/**
 * Returns a thumbnail URL for a Google Drive photo (or raw URL if not a Drive link).
 */
export function getDrivePhotoThumbUrl(rawUrl: string, width = 480): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const fileId = extractGoogleDriveId(trimmed);
  return fileId ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w${width}` : trimmed;
}

/**
 * Returns a direct download URL for a Google Drive file (or raw URL if not a Drive link).
 */
export function getDriveDownloadUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const fileId = extractGoogleDriveId(trimmed);
  return fileId ? `https://drive.google.com/uc?export=download&id=${fileId}` : trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function chunkPhotos<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function buildPrintHtml({ photos, vehicleTitle, vehicleSubtitle }: PrintVehiclePhotosOptions): string {
  const safeTitle = escapeHtml(vehicleTitle.trim() || 'ภาพยานพาหนะ');
  const safeSubtitle = vehicleSubtitle?.trim() ? escapeHtml(vehicleSubtitle.trim()) : '';

  const totalPhotos = photos.length;
  const layoutClass =
    totalPhotos === 1 ? 'layout-single' : totalPhotos === 2 ? 'layout-two' : 'layout-grid';
  const perPage = totalPhotos === 1 ? 1 : totalPhotos === 2 ? 2 : 4;
  const pages = chunkPhotos(photos, perPage);
  const totalPages = pages.length;

  const pagesHtml = pages
    .map((pagePhotos, pageIndex) => {
      const startIndex = pageIndex * perPage;
      const showPageNumber = totalPhotos > 2 || totalPages > 1;
      const cardsHtml = pagePhotos
        .map((rawUrl, localIdx) => {
          const globalIdx = startIndex + localIdx;
          const rawDisplayUrl = getDrivePhotoDisplayUrl(rawUrl, 1600);
          const rawFallbackUrl = getDrivePhotoThumbUrl(rawUrl, 1200);
          const displaySrc = escapeHtml(rawDisplayUrl);
          const fallbackAttr =
            rawFallbackUrl && rawFallbackUrl !== rawDisplayUrl
              ? ` data-fallback-src="${escapeHtml(rawFallbackUrl)}"`
              : '';
          return `
            <figure class="photo-cell">
              <div class="photo-frame">
                <img
                  src="${displaySrc}"
                  alt="รูปที่ ${globalIdx + 1}"${fallbackAttr}
                />
              </div>
              <figcaption class="photo-caption">รูปที่ ${globalIdx + 1} / ${totalPhotos}</figcaption>
            </figure>
          `;
        })
        .join('');

      return `
        <section class="print-page">
          <header class="page-header">
            <div class="header-text">
              <h1 class="vehicle-title">${safeTitle}</h1>
              ${safeSubtitle ? `<p class="vehicle-subtitle">${safeSubtitle}</p>` : ''}
            </div>
            <div class="header-meta">
              <span class="photo-count">จำนวน ${totalPhotos} รูป</span>
              ${showPageNumber ? `<span class="page-num">หน้า ${pageIndex + 1} / ${totalPages}</span>` : ''}
            </div>
          </header>
          <main class="photo-grid ${layoutClass}">
            ${cardsHtml}
          </main>
        </section>
      `;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      font-family: 'Sarabun', 'TH Sarabun New', 'Tahoma', sans-serif;
      color: #1e293b;
      background: #ffffff;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-page {
      width: 100%;
      height: 268mm;
      display: flex;
      flex-direction: column;
      gap: 4mm;
      page-break-after: always;
      break-after: page;
    }
    .print-page:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .page-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8mm;
      padding-bottom: 3mm;
      border-bottom: 1.5pt solid #6d28d9;
      flex-shrink: 0;
    }
    .header-text {
      min-width: 0;
      flex: 1;
    }
    .vehicle-title {
      font-size: 15pt;
      font-weight: 700;
      color: #1e1b4b;
      line-height: 1.25;
      word-break: break-word;
    }
    .vehicle-subtitle {
      margin-top: 1mm;
      font-size: 10.5pt;
      color: #475569;
      line-height: 1.3;
      word-break: break-word;
    }
    .header-meta {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 1mm;
      flex-shrink: 0;
      font-size: 9.5pt;
      color: #475569;
      white-space: nowrap;
    }
    .page-num {
      font-weight: 700;
      color: #5b21b6;
    }
    .photo-grid {
      flex: 1;
      min-height: 0;
      display: grid;
      gap: 4.5mm;
    }
    .photo-grid.layout-single {
      grid-template-columns: 1fr;
      grid-template-rows: minmax(0, 1fr);
    }
    .photo-grid.layout-two {
      grid-template-columns: 1fr;
      grid-template-rows: repeat(2, minmax(0, 1fr));
      gap: 5.5mm;
    }
    .photo-grid.layout-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      gap: 4.5mm;
    }
    .photo-cell {
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      border: 0.75pt solid #e2e8f0;
      border-radius: 3mm;
      padding: 2.5mm;
      background: #fafafa;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .photo-frame {
      flex: 1;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: #ffffff;
      border-radius: 2mm;
    }
    .photo-frame img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
    }
    .photo-caption {
      margin-top: 1.8mm;
      text-align: center;
      font-size: 9pt;
      font-weight: 600;
      color: #475569;
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  ${pagesHtml}
</body>
</html>`;
}

/**
 * Popup-blocker-safe print engine using a hidden iframe.
 * Layout rules (A4 Portrait):
 * - 1 photo:  1 photo per page (full page)
 * - 2 photos: 2 photos per page (stacked vertically, 1 col x 2 rows)
 * - 3+ photos: 2x2 grid (4 photos per page) with page numbers (หน้า X / Y)
 */
export async function printVehiclePhotos(options: PrintVehiclePhotosOptions): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const cleanedPhotos = options.photos.map((u) => String(u || '').trim()).filter(Boolean);
  if (cleanedPhotos.length === 0) return;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  let cleaned = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    window.removeEventListener('afterprint', cleanup);
    try {
      iframe.contentWindow?.removeEventListener('afterprint', cleanup);
    } catch {
      // Ignore cross-origin / detached iframe errors
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  try {
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      cleanup();
      return;
    }

    doc.open();
    doc.write(
      buildPrintHtml({
        photos: cleanedPhotos,
        vehicleTitle: options.vehicleTitle,
        vehicleSubtitle: options.vehicleSubtitle,
      })
    );
    doc.close();

    const imgs = Array.from(doc.querySelectorAll('img'));
    const allImagesLoaded = Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            const done = () => {
              img.removeEventListener('load', done);
              img.removeEventListener('error', onError);
              resolve();
            };
            const tryFallbackOrDone = () => {
              const fallbackSrc = img.dataset.fallbackSrc;
              if (fallbackSrc && !img.dataset.fbTried) {
                img.dataset.fbTried = '1';
                img.src = fallbackSrc;
                return;
              }
              done();
            };
            const onError = () => {
              tryFallbackOrDone();
            };

            if (img.complete) {
              if (img.naturalWidth > 0) {
                resolve();
                return;
              }
              // Image already failed before listeners were attached
              const fallbackSrc = img.dataset.fallbackSrc;
              if (fallbackSrc && !img.dataset.fbTried) {
                img.dataset.fbTried = '1';
                img.addEventListener('load', done, { once: true });
                img.addEventListener('error', onError);
                img.src = fallbackSrc;
                return;
              }
              resolve();
              return;
            }

            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', onError);
          })
      )
    );

    let loadTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeout8s = new Promise<void>((resolve) => {
      loadTimeoutId = setTimeout(resolve, 8000);
    });

    try {
      await Promise.race([allImagesLoaded, timeout8s]);
    } finally {
      if (loadTimeoutId !== null) {
        clearTimeout(loadTimeoutId);
        loadTimeoutId = null;
      }
    }

    win.addEventListener('afterprint', cleanup, { once: true });
    window.addEventListener('afterprint', cleanup, { once: true });
    // Fallback cleanup in case afterprint does not fire on some browsers
    fallbackTimer = setTimeout(cleanup, 60_000);

    win.focus();
    win.print();
  } catch {
    cleanup();
  }
}

export function VehiclePhotoLightbox({
  photos,
  initialIndex,
  vehicleTitle,
  vehicleSubtitle,
  onClose,
}: VehiclePhotoLightboxProps) {
  const clampIndex = useCallback(
    (idx: number) => {
      if (photos.length === 0) return 0;
      return Math.min(Math.max(0, idx), photos.length - 1);
    },
    [photos.length]
  );

  const [currentIndex, setCurrentIndex] = useState<number>(() => clampIndex(initialIndex));
  const [imgFallbackStage, setImgFallbackStage] = useState<0 | 1 | 2>(0);
  const [isPrinting, setIsPrinting] = useState(false);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setCurrentIndex(clampIndex(initialIndex));
  }, [initialIndex, clampIndex]);

  useEffect(() => {
    setImgFallbackStage(0);
  }, [currentIndex, photos]);

  useEffect(() => {
    activeThumbRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'center',
      block: 'nearest',
    });
  }, [currentIndex]);

  const goPrev = useCallback(() => {
    if (photos.length <= 1) return;
    setCurrentIndex((prev) => (prev - 1 + photos.length) % photos.length);
  }, [photos.length]);

  const goNext = useCallback(() => {
    if (photos.length <= 1) return;
    setCurrentIndex((prev) => (prev + 1) % photos.length);
  }, [photos.length]);

  // Capture-phase keyboard handler so Escape closes ONLY the lightbox and never parent modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        goNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onClose, goPrev, goNext]);

  if (typeof document === 'undefined' || photos.length === 0) return null;

  const safeIndex = clampIndex(currentIndex);
  const currentRawUrl = photos[safeIndex];
  const currentDisplayUrl =
    imgFallbackStage === 0
      ? getDrivePhotoDisplayUrl(currentRawUrl, 1600)
      : imgFallbackStage === 1
        ? getDrivePhotoThumbUrl(currentRawUrl, 1200)
        : currentRawUrl;

  const handleSaveCurrent = () => {
    const downloadUrl = getDriveDownloadUrl(currentRawUrl);
    if (!downloadUrl) return;
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = `${vehicleTitle.trim().replace(/[\\/:*?"<>|]/g, '_') || 'vehicle'}_${safeIndex + 1}.jpg`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePrintCurrent = async () => {
    if (isPrinting) return;
    setIsPrinting(true);
    try {
      await printVehiclePhotos({
        photos: [currentRawUrl],
        vehicleTitle,
        vehicleSubtitle,
      });
    } finally {
      setIsPrinting(false);
    }
  };

  const handlePrintAll = async () => {
    if (isPrinting) return;
    setIsPrinting(true);
    try {
      await printVehiclePhotos({
        photos,
        vehicleTitle,
        vehicleSubtitle,
      });
    } finally {
      setIsPrinting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`ดูรูปภาพ ${vehicleTitle}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[10010] bg-black/55 backdrop-blur-xl backdrop-saturate-150 flex flex-col select-none"
    >
      {/* Top Toolbar */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="px-4 sm:px-6 py-3 bg-black/35 backdrop-blur-md border-b border-white/15 flex flex-wrap items-center justify-between gap-3 shrink-0"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2.5 py-0.5 rounded-full bg-violet-600/90 text-white text-xs font-bold shrink-0">
              รูปที่ {safeIndex + 1} / {photos.length}
            </span>
            <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
              {vehicleTitle}
            </h3>
          </div>
          {vehicleSubtitle && (
            <p className="text-xs text-slate-300/85 truncate mt-0.5">{vehicleSubtitle}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleSaveCurrent}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-download" />
            <span>บันทึก</span>
          </button>

          <button
            type="button"
            onClick={handlePrintCurrent}
            disabled={isPrinting}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid ${isPrinting ? 'fa-spinner fa-spin' : 'fa-print'}`} />
            <span>พิมพ์รูปนี้</span>
          </button>

          <button
            type="button"
            onClick={handlePrintAll}
            disabled={isPrinting}
            className="px-3 py-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white text-xs font-bold transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <i className={`fa-solid ${isPrinting ? 'fa-spinner fa-spin' : 'fa-images'}`} />
            <span>พิมพ์ทุกรูป ({photos.length})</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างดูรูปภาพ"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white flex items-center justify-center transition cursor-pointer ml-1"
          >
            <i className="fa-solid fa-xmark text-base" />
          </button>
        </div>
      </div>

      {/* Main Photo Stage */}
      <div
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
        className="relative flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8"
      >
        {photos.length > 1 && (
          <button
            type="button"
            onClick={goPrev}
            onMouseDown={(e) => e.stopPropagation()}
            aria-label="รูปก่อนหน้า"
            className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/40 backdrop-blur-md border border-white/20 hover:bg-violet-600/80 text-white flex items-center justify-center transition cursor-pointer shadow-lg"
          >
            <i className="fa-solid fa-chevron-left text-base" />
          </button>
        )}

        <img
          key={`${safeIndex}-${imgFallbackStage}`}
          src={currentDisplayUrl}
          alt={`${vehicleTitle} - รูปที่ ${safeIndex + 1}`}
          onMouseDown={(e) => e.stopPropagation()}
          onError={() => {
            setImgFallbackStage((stage) => (stage < 2 ? ((stage + 1) as 1 | 2) : stage));
          }}
          className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
        />

        {photos.length > 1 && (
          <button
            type="button"
            onClick={goNext}
            onMouseDown={(e) => e.stopPropagation()}
            aria-label="รูปถัดไป"
            className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full bg-black/40 backdrop-blur-md border border-white/20 hover:bg-violet-600/80 text-white flex items-center justify-center transition cursor-pointer shadow-lg"
          >
            <i className="fa-solid fa-chevron-right text-base" />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="px-4 py-3 bg-black/35 backdrop-blur-md border-t border-white/15 shrink-0"
      >
        <div className="flex items-center justify-center gap-2 overflow-x-auto pb-0.5">
          {photos.map((url, idx) => {
            const isActive = idx === safeIndex;
            return (
              <button
                key={`${url}-${idx}`}
                ref={isActive ? activeThumbRef : null}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                aria-label={`ดูรูปที่ ${idx + 1}`}
                aria-current={isActive ? 'true' : undefined}
                className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden shrink-0 border-2 transition cursor-pointer ${
                  isActive
                    ? 'border-[#F6DE51] ring-2 ring-violet-500/60 scale-105 opacity-100'
                    : 'border-white/15 opacity-60 hover:opacity-95'
                }`}
              >
                <img
                  src={getDrivePhotoThumbUrl(url, 200)}
                  alt={`ภาพย่อ ${idx + 1}`}
                  loading="lazy"
                  onError={(e) => {
                    const el = e.currentTarget;
                    const stage = el.dataset.fb || '0';
                    if (stage === '0') {
                      el.dataset.fb = '1';
                      const altUrl = getDrivePhotoDisplayUrl(url, 400);
                      if (altUrl && altUrl !== el.src) {
                        el.src = altUrl;
                        return;
                      }
                    }
                    if (stage !== '2') {
                      el.dataset.fb = '2';
                      if (url && el.src !== url) el.src = url;
                    }
                  }}
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[10px] font-bold text-white leading-tight">
                  {idx + 1}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}
