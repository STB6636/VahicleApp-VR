-- =============================================================================
-- Vehicle App — Migration 005: Per-Webapp Admin Visibility Scope Alignment
-- Schema: vehicleapp (ZERO DDL changes to `public` schema)
--
-- Aligns Vehicle App RLS strictly with Portal SSO-VR Migration 019:
--   - `vehicleapp.fn_my_vehicle_admin_scope()` reads per-webapp `scope_level_no`
--     and `org_unit_id` from `public.user_app_permissions` for `VEHICLE_APP`
--     (with safe legacy fallback to `public.user_admin_scopes` when unset).
--   - `vehicleapp.fn_is_vehicle_admin()` and `vehicleapp.fn_can_access_vehicle()`
--     honor the user's VEHICLE_APP role (`SUPERADMIN`/`ADMIN`/`USER`) and
--     per-webapp visibility scope independently of their Portal role.
-- =============================================================================

CREATE OR REPLACE FUNCTION vehicleapp.fn_my_vehicle_admin_scope()
RETURNS TABLE (scope_level_no smallint, org_unit_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = vehicleapp, public
AS $$
DECLARE
  v_app_scope_level smallint;
  v_app_org_id uuid;
  v_portal_role text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  SELECT uap.scope_level_no, uap.org_unit_id
  INTO v_app_scope_level, v_app_org_id
  FROM public.user_app_permissions uap
  JOIN public.webapps w ON w.id = uap.webapp_id
  JOIN public.webapp_roles wr ON wr.id = uap.webapp_role_id
  WHERE uap.user_id = auth.uid()
    AND upper(w.app_code) = 'VEHICLE_APP'
    AND w.status <> 'DISABLED'
    AND uap.is_allowed = true
    AND wr.is_active = true
    AND (uap.expires_at IS NULL OR uap.expires_at > now())
    AND (upper(wr.role_code) = 'ADMIN' OR wr.hierarchy_level >= 50)
  LIMIT 1;

  IF v_app_scope_level IN (2, 3) AND v_app_org_id IS NOT NULL THEN
    RETURN QUERY SELECT v_app_scope_level, v_app_org_id;
    RETURN;
  END IF;

  -- Legacy fallback: Portal ADMIN scope if per-app scope was not explicitly populated
  v_portal_role := public.fn_current_user_role();
  IF v_portal_role = 'ADMIN' THEN
    RETURN QUERY SELECT s.scope_level_no, s.org_unit_id FROM public.fn_my_admin_scope() s LIMIT 1;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION vehicleapp.fn_is_vehicle_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = vehicleapp, public
AS $$
  SELECT vehicleapp.fn_is_vehicle_superadmin()
    OR (
      vehicleapp.fn_has_vehicle_app_access()
      AND vehicleapp.fn_my_app_role_level() >= 50
    );
$$;

CREATE OR REPLACE FUNCTION vehicleapp.fn_can_access_vehicle(
  p_office_id uuid,
  p_department_id uuid,
  p_caretaker_personnel_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = vehicleapp, public
AS $$
DECLARE
  v_portal_role text;
  v_app_level integer;
  v_scope_level smallint;
  v_scope_org uuid;
  v_my_pid uuid;
  v_my_dept_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  v_portal_role := public.fn_current_user_role();
  IF v_portal_role = 'SUPERADMIN' THEN
    RETURN true;
  END IF;

  v_app_level := vehicleapp.fn_my_app_role_level();
  IF v_app_level <= 0 THEN
    RETURN false;
  END IF;

  -- App-level SuperAdmin (hierarchy_level >= 90) sees all vehicles
  IF v_app_level >= 90 THEN
    RETURN true;
  END IF;

  -- App-level Admin (hierarchy_level >= 50): strictly enforce per-webapp visibility scope (Lv2 or Lv3)
  IF v_app_level >= 50 THEN
    SELECT s.scope_level_no, s.org_unit_id
    INTO v_scope_level, v_scope_org
    FROM vehicleapp.fn_my_vehicle_admin_scope() s
    LIMIT 1;

    IF v_scope_level = 2 THEN
      RETURN p_office_id IS NOT NULL AND p_office_id = v_scope_org;
    ELSIF v_scope_level = 3 THEN
      RETURN p_department_id IS NOT NULL AND p_department_id = v_scope_org;
    END IF;

    RETURN false;
  END IF;

  -- Standard USER: direct caretaker OR same department (Lv3)
  SELECT u.personnel_id, pa.department_id
  INTO v_my_pid, v_my_dept_id
  FROM public.users u
  LEFT JOIN public.personnel_assignments pa ON pa.personnel_id = u.personnel_id
  WHERE u.id = auth.uid() AND u.status = 'ACTIVE'
  LIMIT 1;

  IF v_my_pid IS NOT NULL AND p_caretaker_personnel_id = v_my_pid THEN
    RETURN true;
  END IF;

  IF v_my_dept_id IS NOT NULL AND p_department_id = v_my_dept_id THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION vehicleapp.fn_my_vehicle_admin_scope() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_is_vehicle_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_can_access_vehicle(uuid, uuid, uuid) TO authenticated;
