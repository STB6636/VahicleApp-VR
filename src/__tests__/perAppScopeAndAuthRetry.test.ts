/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAdminScopeSummary,
  getVehicleRoleLabel,
  isVehicleAdminOrAbove,
  markPortalHandshakeFlag,
  resolveEffectiveVehicleAdminScope,
  useAuthStore,
} from '@/stores/useAuthStore';
import { PortalApiError, PortalSsoClient } from '@/lib/portal-sso-sdk';
import { supabase } from '@/lib/supabaseClient';
import { SESSION_REVOKED_MESSAGE, verifyExistingPortalSession } from '@/services/ssoAuthService';
import { portalDirectoryService } from '@/services/portalDirectoryService';

describe('Vehicle App — Per-Webapp Admin Scope & 401 Refresh-and-Retry Resilience', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    useAuthStore.setState({
      hydrated: false,
      ssoVerified: false,
      user: null,
      personnel: null,
      appPermission: null,
      blockReason: null,
      blockMessage: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('honors per-webapp ADMIN role and visibility scope independently of Portal USER/ADMIN role', () => {
    // Portal USER granted VEHICLE_APP = ADMIN with Lv2 org scope
    const portalUserWithAppAdmin = { id: 'u-1', role: 'USER' as const, admin_scope: null };
    const lv2Perm = {
      role_code: 'ADMIN',
      role_name_th: 'Admin',
      hierarchy_level: 50,
      admin_scope: {
        scope_level_no: 2 as const,
        org_unit_id: 'off-1',
        org_unit_name: 'สำนักงานตรวจและบังคับการ',
      },
    };
    expect(isVehicleAdminOrAbove(portalUserWithAppAdmin, lv2Perm)).toBe(true);
    expect(resolveEffectiveVehicleAdminScope(portalUserWithAppAdmin, lv2Perm)).toEqual(lv2Perm.admin_scope);
    expect(getVehicleRoleLabel(portalUserWithAppAdmin, lv2Perm)).toBe('Admin (สำนักงาน/กอง)');
    expect(getAdminScopeSummary(portalUserWithAppAdmin, lv2Perm)).toEqual({
      levelLabel: 'มุมมองสำนักงาน/กอง (Lv2)',
      orgName: 'สำนักงานตรวจและบังคับการ',
      isUnassignedAdmin: false,
    });

    // Portal USER granted VEHICLE_APP = ADMIN with Lv3 org scope
    const lv3Perm = {
      role_code: 'ADMIN',
      role_name_th: 'Admin',
      hierarchy_level: 50,
      admin_scope: {
        scope_level_no: 3 as const,
        org_unit_id: 'dept-1',
        org_unit_name: 'ฝ่ายบริหารงานทั่วไป',
      },
    };
    expect(getVehicleRoleLabel(portalUserWithAppAdmin, lv3Perm)).toBe('Admin (ส่วน/ฝ่าย)');
    expect(getAdminScopeSummary(portalUserWithAppAdmin, lv3Perm)).toEqual({
      levelLabel: 'มุมมองส่วน/ฝ่าย (Lv3)',
      orgName: 'ฝ่ายบริหารงานทั่วไป',
      isUnassignedAdmin: false,
    });

    // Portal USER with VEHICLE_APP = ADMIN but missing scope -> unassigned warning
    expect(
      getAdminScopeSummary(portalUserWithAppAdmin, {
        role_code: 'ADMIN',
        role_name_th: 'Admin',
        hierarchy_level: 50,
        admin_scope: null,
      }).isUnassignedAdmin
    ).toBe(true);

    // Portal ADMIN who was explicitly granted VEHICLE_APP = USER -> NOT vehicle admin
    const portalAdminWithAppUser = {
      id: 'u-2',
      role: 'ADMIN' as const,
      admin_scope: { scope_level_no: 2 as const, org_unit_id: 'off-1', org_unit_name: 'กอง A' },
    };
    const appUserPerm = {
      role_code: 'USER',
      role_name_th: 'User',
      hierarchy_level: 10,
      admin_scope: null,
    };
    expect(isVehicleAdminOrAbove(portalAdminWithAppUser, appUserPerm)).toBe(false);
    expect(getVehicleRoleLabel(portalAdminWithAppUser, appUserPerm)).toBe('User');
  });

  it('PortalSsoClient throws PortalApiError with status and error code on HTTP 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, code: 'SESSION_REVOKED', message: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const client = new PortalSsoClient({
      portalApiUrl: 'https://portal.test/functions/v1/portal-api',
      appCode: 'VEHICLE_APP',
      accessToken: 'stale-jwt',
    });

    try {
      await client.getMe();
      expect.fail('Expected PortalApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(PortalApiError);
      expect((err as PortalApiError).status).toBe(401);
      expect((err as PortalApiError).code).toBe('SESSION_REVOKED');
    }
  });

  it('verifyExistingPortalSession refreshes once on 401 and succeeds with the new token', async () => {
    markPortalHandshakeFlag(true);
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: 'old-jwt' } },
      error: null,
    } as never);

    const refreshSpy = vi.spyOn(supabase.auth, 'refreshSession').mockResolvedValue({
      data: { session: { access_token: 'refreshed-jwt' } },
      error: null,
    } as never);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization === 'Bearer old-jwt') {
        return new Response(
          JSON.stringify({ success: false, code: 'INVALID_OR_EXPIRED_TOKEN', message: 'Unauthorized' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          user: { id: 'u-1', username: 'admin1', role: 'USER', status: 'ACTIVE', must_change_credential: false },
          personnel: { id: 'p-1', full_name: 'นายทดสอบ ระบบ' },
          app_permission: {
            role_code: 'ADMIN',
            role_name_th: 'Admin',
            hierarchy_level: 50,
            admin_scope: { scope_level_no: 2, org_unit_id: 'off-1', org_unit_name: 'สำนักงานตรวจฯ' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const ok = await verifyExistingPortalSession();
    expect(ok).toBe(true);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().ssoVerified).toBe(true);
    expect(useAuthStore.getState().appPermission?.admin_scope?.org_unit_id).toBe('off-1');
  });

  it('verifyExistingPortalSession maps unrecoverable 401 SESSION_REVOKED to clear Thai SESSION_REVOKED_MESSAGE', async () => {
    markPortalHandshakeFlag(true);
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: 'zombie-jwt' } },
      error: null,
    } as never);

    vi.spyOn(supabase.auth, 'refreshSession').mockResolvedValue({
      data: { session: null },
      error: { message: 'Session not found' },
    } as never);

    const signOutSpy = vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null } as never);

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, code: 'SESSION_REVOKED', message: 'Unauthorized' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const ok = await verifyExistingPortalSession();
    expect(ok).toBe(false);
    expect(signOutSpy).toHaveBeenCalledWith({ scope: 'local' });
    expect(useAuthStore.getState().blockReason).toBe('SESSION_EXPIRED');
    expect(useAuthStore.getState().blockMessage).toBe(SESSION_REVOKED_MESSAGE);
  });

  it('portalDirectoryService.listOrgUnits retries once after 401 via refreshSession', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { access_token: 'stale-jwt' } },
      error: null,
    } as never);
    const refreshSpy = vi.spyOn(supabase.auth, 'refreshSession').mockResolvedValue({
      data: { session: { access_token: 'new-jwt' } },
      error: null,
    } as never);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization === 'Bearer stale-jwt') {
        return new Response(JSON.stringify({ success: false, code: 'INVALID_OR_EXPIRED_TOKEN' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          success: true,
          levels: [{ id: 'lvl-2', level_no: 2 }],
          data: [{ id: 'off-1', level_id: 'lvl-2', name_th: 'สำนักงานตรวจฯ' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const units = await portalDirectoryService.listOrgUnits();
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(units).toHaveLength(1);
    expect(units[0].level_no).toBe(2);
  });
});
