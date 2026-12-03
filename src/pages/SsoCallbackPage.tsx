import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { extractSsoTokenFromLocation, stripSsoTokenFromUrl } from '@/lib/portalClient';
import { exchangeSsoTokenAndSignIn, PortalAuthBlockedError } from '@/services/ssoAuthService';
import { useAuthStore } from '@/stores/useAuthStore';
import { SsoLoadingScreen } from '@/components/common/SsoLoadingScreen';

function clearSsoTokenFromBrowserUrl(): void {
  try {
    const cleanUrl = stripSsoTokenFromUrl(window.location.href);
    window.history.replaceState({}, document.title, cleanUrl);
  } catch {
    // ignore history errors
  }
}

export function SsoCallbackPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const executedRef = useRef(false);
  const [statusMessage, setStatusMessage] = useState('กำลังตรวจสอบสิทธิ์การเข้าใช้งาน');

  useEffect(() => {
    if (executedRef.current) return;
    executedRef.current = true;

    const ssoToken = extractSsoTokenFromLocation(
      window.location.search || location.search,
      window.location.hash || location.hash
    );

    if (!ssoToken) {
      clearSsoTokenFromBrowserUrl();
      useAuthStore
        .getState()
        .setBlocked('DIRECT_ACCESS_BLOCKED', 'ไม่พบ SSO Token กรุณาเปิดระบบผ่าน Portal SSO-VR เท่านั้น');
      navigate('/portal-required', { replace: true });
      return;
    }

    // Immediately strip one-time sso_token from browser URL bar before network I/O
    // so neither success nor failure can leak the token or trigger a HashRouter loop.
    clearSsoTokenFromBrowserUrl();

    (async () => {
      try {
        setStatusMessage('กำลังแลก One-Time SSO Token และสร้างเซสชัน...');
        await exchangeSsoTokenAndSignIn(ssoToken);
        navigate('/dashboard', { replace: true });
      } catch (err) {
        if (err instanceof PortalAuthBlockedError) {
          useAuthStore.getState().setBlocked(err.reason, err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'ไม่สามารถยืนยันตัวตนจาก Portal SSO-VR ได้';
          useAuthStore.getState().setBlocked('SSO_EXCHANGE_FAILED', msg);
        }
        navigate('/portal-required', { replace: true });
      }
    })();
  }, [location.hash, location.search, navigate]);

  return <SsoLoadingScreen subtitle={statusMessage} />;
}
