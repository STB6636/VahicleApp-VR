import { useEffect, useState } from 'react';
import { useOptionalTheme } from '@/contexts/ThemeContext';
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient';
import { extractGoogleDriveId } from '@/services/driveBridgeService';
import { GiantSwingBackdrop } from '@/components/common/GiantSwingBackdrop';

const AGENCY_LOGO_CACHE_KEY = 'vehicleapp_portal_agency_logo_url';

function readCachedLogoUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(AGENCY_LOGO_CACHE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function writeCachedLogoUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (url) {
      window.localStorage.setItem(AGENCY_LOGO_CACHE_KEY, url);
    } else {
      window.localStorage.removeItem(AGENCY_LOGO_CACHE_KEY);
    }
  } catch {
    // ignore storage quota / privacy mode restrictions
  }
}

function isGoogleDriveUrl(url: string): boolean {
  return /drive\.google\.com|docs\.google\.com|googleusercontent\.com/i.test(url);
}

function resolveLogoCandidates(rawUrl: string): { primary: string; fallback: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { primary: '', fallback: '' };
  if (isGoogleDriveUrl(trimmed)) {
    const driveId = extractGoogleDriveId(trimmed);
    if (driveId) {
      const normalized = `https://lh3.googleusercontent.com/d/${driveId}`;
      return {
        primary: normalized,
        fallback: trimmed !== normalized ? trimmed : '',
      };
    }
  }
  return { primary: trimmed, fallback: '' };
}

function extractLogoUrlFromPublicSettings(data: unknown): string | null {
  if (Array.isArray(data)) {
    if (data.length === 0) return null;
    const row = data.find(
      (item): item is { key?: string; value?: string | null } =>
        Boolean(item) && typeof item === 'object' && (item as { key?: string }).key === 'logo_url'
    );
    return String(row?.value ?? '').trim();
  }
  if (data && typeof data === 'object' && 'logo_url' in data) {
    return String((data as { logo_url?: unknown }).logo_url ?? '').trim();
  }
  return null;
}

export interface SsoLoadingScreenProps {
  subtitle?: string;
}

export function SsoLoadingScreen({ subtitle }: SsoLoadingScreenProps) {
  const isDark = useOptionalTheme()?.isDark ?? false;
  const [logoState, setLogoState] = useState<{
    rawUrl: string;
    stage: 'primary' | 'fallback' | 'broken';
  }>(() => ({
    rawUrl: readCachedLogoUrl(),
    stage: 'primary',
  }));

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;

    (async () => {
      try {
        const { data, error } = await supabase.schema('public').rpc('fn_get_public_settings');
        if (cancelled || error) return;
        const resolved = extractLogoUrlFromPublicSettings(data);
        if (resolved !== null) {
          writeCachedLogoUrl(resolved);
          setLogoState((prev) =>
            prev.rawUrl === resolved ? prev : { rawUrl: resolved, stage: 'primary' }
          );
        }
      } catch {
        // fail-safe: keep cached logo or fallback icon
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const { primary, fallback } = resolveLogoCandidates(logoState.rawUrl);
  const displaySrc =
    logoState.stage === 'primary' ? primary : logoState.stage === 'fallback' ? fallback : '';

  const handleImgError = () => {
    setLogoState((prev) => {
      if (prev.stage === 'primary' && fallback) {
        return { ...prev, stage: 'fallback' };
      }
      return { ...prev, stage: 'broken' };
    });
  };

  return (
    <div className="bma-pastel-giant-swing-canvas relative min-h-screen w-full flex items-center justify-center overflow-hidden px-4 py-8">
      <GiantSwingBackdrop isDark={isDark} />

      <div className="relative z-10 w-full max-w-sm rounded-3xl bg-white/85 dark:bg-[#0F2320]/85 backdrop-blur-md border border-emerald-200/70 dark:border-emerald-800/60 shadow-2xl px-8 py-9 text-center">
        {/* Agency Logo with Spinning & Radiant Emerald/Gold Aura Glow */}
        <div className="relative mx-auto mb-6 flex h-24 w-24 items-center justify-center">
          <div
            aria-hidden="true"
            className="bma-logo-aura-halo pointer-events-none absolute -inset-2 rounded-full"
          />
          {displaySrc ? (
            <div className="bma-logo-spin-glow relative flex h-20 w-20 items-center justify-center bg-transparent">
              <img
                src={displaySrc}
                alt="ตราสัญลักษณ์หน่วยงาน"
                referrerPolicy="no-referrer"
                onError={handleImgError}
                className="h-full w-full object-contain bg-transparent"
              />
            </div>
          ) : (
            <div className="bma-logo-spin-glow relative flex h-20 w-20 items-center justify-center rounded-full bg-white/95 dark:bg-[#132E28]/95 border-2 border-emerald-300/80 dark:border-emerald-500/50 p-2.5">
              <i
                aria-hidden="true"
                className="fa-solid fa-building-shield text-3xl text-emerald-700 dark:text-emerald-300"
              />
            </div>
          )}
        </div>

        {/* Heading + 3 Staggered Animated Loading Dots */}
        <h1 className="text-xl font-extrabold tracking-tight text-emerald-950 dark:text-emerald-50 inline-flex items-baseline justify-center">
          <span>กำลังเชื่อมต่อ</span>
          <span className="bma-loading-dots ml-1 inline-flex items-baseline gap-0.5" aria-hidden="true">
            <span className="bma-loading-dot">.</span>
            <span className="bma-loading-dot">.</span>
            <span className="bma-loading-dot">.</span>
          </span>
        </h1>

        {subtitle && (
          <p className="mt-2.5 text-sm font-medium text-emerald-800/85 dark:text-emerald-200/80 leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}
