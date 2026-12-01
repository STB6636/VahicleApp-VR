-- =============================================================================
-- Vehicle App — Migration 006: Mooring Pole (3-Category Assets), Interactive
--                              pg_cron Toggle, Safe Data Reset, & Realtime
-- Schema: vehicleapp (ZERO DDL changes to `public` schema)
--
-- Features:
--   1. 3-Category vehicle_types (`CAR`, `VESSEL`, `OTHER`) + seed `MOORING_POLE`
--      ('เสาผูกเรือ').
--   2. Asset fields on `vehicleapp.vehicles` (`asset_name`, `license_no`,
--      `license_issue_date`, `license_doc_url`) + child table
--      `vehicleapp.mooring_pole_vessels` with scoped RLS.
--   3. Updated `vehicleapp.v_vehicles_enriched` (with `asset_category`, asset
--      fields, `linked_vessels_count`, `linked_vessels`, and `OTHER` label)
--      & `vehicleapp.fn_record_vehicle_activity()` supporting `OTHER` renewals.
--   4. Safe transactional reset RPC `vehicleapp.fn_reset_transactional_data(text)`
--      (SuperAdmin + exact Thai confirm phrase `'ลบข้อมูล'`, preserves
--      `vehicle_types` and `app_settings`).
--   5. Interactive `pg_cron` status & toggle RPCs:
--      - `vehicleapp.fn_get_daily_cron_status()`
--      - `vehicleapp.fn_set_daily_cron_enabled(boolean)`
--      (and backward-compatible `vehicleapp.fn_get_cron_status()`).
--   6. Enable Supabase Realtime on `vehicleapp.vehicles` and
--      `vehicleapp.notification_reads`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. 3-Category Vehicle Types (`CAR`, `VESSEL`, `OTHER`) + Seed `MOORING_POLE`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicle_types
  ADD COLUMN IF NOT EXISTS asset_category text NOT NULL DEFAULT 'CAR';

UPDATE vehicleapp.vehicle_types
SET asset_category = 'VESSEL'
WHERE asset_category = 'CAR'
  AND is_vessel = true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_vehicle_types_asset_category'
      AND conrelid = 'vehicleapp.vehicle_types'::regclass
  ) THEN
    ALTER TABLE vehicleapp.vehicle_types
      ADD CONSTRAINT chk_vehicle_types_asset_category
      CHECK (asset_category IN ('CAR', 'VESSEL', 'OTHER'));
  END IF;
END $$;

INSERT INTO vehicleapp.vehicle_types (
  code,
  name_th,
  is_vessel,
  asset_category,
  default_caretaker_position,
  icon_name,
  sort_order,
  is_active
)
VALUES (
  'MOORING_POLE',
  'เสาผูกเรือ',
  false,
  'OTHER',
  'นายท้ายเรือ',
  'fa-anchor',
  5,
  true
)
ON CONFLICT (code) DO UPDATE
SET asset_category = 'OTHER',
    is_active = true;

-- -----------------------------------------------------------------------------
-- 2. Asset Fields on `vehicleapp.vehicles` + `vehicleapp.mooring_pole_vessels`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles
  ADD COLUMN IF NOT EXISTS asset_name text,
  ADD COLUMN IF NOT EXISTS license_no text,
  ADD COLUMN IF NOT EXISTS license_issue_date date,
  ADD COLUMN IF NOT EXISTS license_doc_url text;

CREATE TABLE IF NOT EXISTS vehicleapp.mooring_pole_vessels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mooring_pole_id uuid NOT NULL REFERENCES vehicleapp.vehicles(id) ON DELETE CASCADE,
  vessel_vehicle_id uuid REFERENCES vehicleapp.vehicles(id) ON DELETE SET NULL,
  vessel_name_manual text,
  vessel_license_no_manual text,
  note text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_mooring_pole_not_self CHECK (
    vessel_vehicle_id IS NULL OR vessel_vehicle_id <> mooring_pole_id
  )
);

CREATE INDEX IF NOT EXISTS idx_mooring_pole_vessels_pole
  ON vehicleapp.mooring_pole_vessels(mooring_pole_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_mooring_pole_vessels_vessel
  ON vehicleapp.mooring_pole_vessels(vessel_vehicle_id)
  WHERE vessel_vehicle_id IS NOT NULL;

ALTER TABLE vehicleapp.mooring_pole_vessels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vapp_select_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels;
CREATE POLICY "vapp_select_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM vehicleapp.vehicles v
      WHERE v.id = mooring_pole_id
        AND vehicleapp.fn_can_access_vehicle(v.office_id, v.department_id, v.caretaker_personnel_id)
    )
  );

DROP POLICY IF EXISTS "vapp_insert_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels;
CREATE POLICY "vapp_insert_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels
  FOR INSERT TO authenticated
  WITH CHECK (
    vehicleapp.fn_is_vehicle_admin()
    AND EXISTS (
      SELECT 1
      FROM vehicleapp.vehicles v
      WHERE v.id = mooring_pole_id
        AND vehicleapp.fn_can_access_vehicle(v.office_id, v.department_id, v.caretaker_personnel_id)
    )
  );

DROP POLICY IF EXISTS "vapp_update_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels;
CREATE POLICY "vapp_update_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels
  FOR UPDATE TO authenticated
  USING (
    vehicleapp.fn_is_vehicle_admin()
    AND EXISTS (
      SELECT 1
      FROM vehicleapp.vehicles v
      WHERE v.id = mooring_pole_id
        AND vehicleapp.fn_can_access_vehicle(v.office_id, v.department_id, v.caretaker_personnel_id)
    )
  )
  WITH CHECK (
    vehicleapp.fn_is_vehicle_admin()
    AND EXISTS (
      SELECT 1
      FROM vehicleapp.vehicles v
      WHERE v.id = mooring_pole_id
        AND vehicleapp.fn_can_access_vehicle(v.office_id, v.department_id, v.caretaker_personnel_id)
    )
  );

DROP POLICY IF EXISTS "vapp_delete_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels;
CREATE POLICY "vapp_delete_mooring_pole_vessels" ON vehicleapp.mooring_pole_vessels
  FOR DELETE TO authenticated
  USING (
    vehicleapp.fn_is_vehicle_admin()
    AND EXISTS (
      SELECT 1
      FROM vehicleapp.vehicles v
      WHERE v.id = mooring_pole_id
        AND vehicleapp.fn_can_access_vehicle(v.office_id, v.department_id, v.caretaker_personnel_id)
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON vehicleapp.mooring_pole_vessels TO authenticated;
GRANT ALL ON vehicleapp.mooring_pole_vessels TO service_role;

-- -----------------------------------------------------------------------------
-- 3. Update `vehicleapp.v_vehicles_enriched` & `vehicleapp.fn_record_vehicle_activity`
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS vehicleapp.v_vehicles_enriched;
CREATE VIEW vehicleapp.v_vehicles_enriched
WITH (security_invoker = true)
AS
SELECT
  v.id,
  v.vehicle_code,
  v.vehicle_type_id,
  vt.code AS vehicle_type_code,
  vt.name_th AS vehicle_type_name,
  vt.sort_order AS vehicle_type_sort_order,
  vt.is_vessel,
  vt.asset_category,
  vt.icon_name AS vehicle_type_icon,
  v.license_plate,
  v.province,
  v.vessel_name,
  v.vessel_license_no,
  v.asset_name,
  v.license_no,
  v.license_issue_date,
  v.license_doc_url,
  CASE
    WHEN vt.asset_category = 'OTHER' THEN
      COALESCE(
        NULLIF(trim(v.asset_name), ''),
        NULLIF(trim(v.license_no), ''),
        NULLIF(trim(v.license_plate), ''),
        v.vehicle_code
      )
    WHEN vt.asset_category = 'VESSEL' OR vt.is_vessel THEN
      COALESCE(
        NULLIF(concat_ws(' | ', NULLIF(v.vessel_name, ''), NULLIF(v.vessel_license_no, '')), ''),
        v.vehicle_code
      )
    ELSE
      COALESCE(
        NULLIF(concat_ws(' ', NULLIF(v.license_plate, ''), NULLIF(v.province, '')), ''),
        v.vehicle_code
      )
  END AS vehicle_label,
  v.brand,
  v.model,
  v.model_year,
  v.engine_cc,
  v.price,
  v.acquisition_date,
  v.disposal_date,
  v.current_expiry_date,
  (v.current_expiry_date - (now() AT TIME ZONE 'Asia/Bangkok')::date) AS days_until_expiry,
  v.office_id,
  ou_off.name_th AS office_name,
  v.department_id,
  ou_dept.name_th AS department_name,
  v.division_id,
  ou_div.name_th AS division_name,
  v.caretaker_personnel_id,
  ct.full_name AS caretaker_name,
  ct.position_display AS caretaker_position_display,
  ct.position_name AS caretaker_position,
  ct.position_level_name AS caretaker_level,
  v.status_code,
  vehicleapp.fn_compute_vehicle_status(v.current_expiry_date, v.is_under_maintenance, v.status_code) AS computed_status_code,
  v.is_under_maintenance,
  v.attachment_folder_id,
  v.latest_file_url,
  v.remarks,
  COALESCE(lv.linked_vessels_count, 0)::integer AS linked_vessels_count,
  COALESCE(lv.linked_vessels, '[]'::jsonb) AS linked_vessels,
  v.created_at,
  v.updated_at
FROM vehicleapp.vehicles v
JOIN vehicleapp.vehicle_types vt ON vt.id = v.vehicle_type_id
LEFT JOIN public.org_units ou_off ON ou_off.id = v.office_id
LEFT JOIN public.org_units ou_dept ON ou_dept.id = v.department_id
LEFT JOIN public.org_units ou_div ON ou_div.id = v.division_id
LEFT JOIN LATERAL vehicleapp.fn_get_caretaker_display(v.caretaker_personnel_id) ct ON true
LEFT JOIN LATERAL (
  SELECT
    count(*)::integer AS linked_vessels_count,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', mpv.id,
          'vessel_vehicle_id', mpv.vessel_vehicle_id,
          'vessel_name', COALESCE(
            NULLIF(trim(vv.vessel_name), ''),
            NULLIF(trim(mpv.vessel_name_manual), ''),
            vv.vehicle_code
          ),
          'vessel_license_no', COALESCE(
            NULLIF(trim(vv.vessel_license_no), ''),
            NULLIF(trim(mpv.vessel_license_no_manual), '')
          ),
          'note', mpv.note,
          'sort_order', mpv.sort_order
        )
        ORDER BY mpv.sort_order ASC, mpv.created_at ASC
      ),
      '[]'::jsonb
    ) AS linked_vessels
  FROM vehicleapp.mooring_pole_vessels mpv
  LEFT JOIN vehicleapp.vehicles vv ON vv.id = mpv.vessel_vehicle_id
  WHERE mpv.mooring_pole_id = v.id
) lv ON true;

GRANT SELECT ON vehicleapp.v_vehicles_enriched TO authenticated, service_role;

-- Drop old 9-argument signature first to avoid PostgREST RPC overload ambiguity
DROP FUNCTION IF EXISTS vehicleapp.fn_record_vehicle_activity(
  uuid[], text, text, date, date, text, text, text, text
);

CREATE OR REPLACE FUNCTION vehicleapp.fn_record_vehicle_activity(
  p_vehicle_ids uuid[],
  p_activity_type text,
  p_document_no text DEFAULT NULL,
  p_start_date date DEFAULT NULL,
  p_expiry_date date DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_details text DEFAULT NULL,
  p_file_url text DEFAULT NULL,
  p_file_name text DEFAULT NULL,
  p_license_issue_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = vehicleapp, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_name text;
  v_is_super boolean;
  v_unique_ids uuid[];
  v_vid uuid;
  v_rec record;
  v_prev_status text;
  v_is_maint boolean;
  v_new_expiry date;
  v_new_vessel_no text;
  v_new_license_no text;
  v_new_license_issue_date date;
  v_new_license_doc_url text;
  v_new_status text;
  v_label text;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT vehicleapp.fn_is_vehicle_admin() THEN
    RAISE EXCEPTION 'Forbidden: เฉพาะผู้ดูแลระบบ (SuperAdmin / Admin) เท่านั้นที่สามารถบันทึกรายการได้' USING ERRCODE = '42501';
  END IF;

  SELECT ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_vehicle_ids, ARRAY[]::uuid[])) AS x WHERE x IS NOT NULL)
  INTO v_unique_ids;

  IF v_unique_ids IS NULL OR array_length(v_unique_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'กรุณาเลือกยานพาหนะอย่างน้อย 1 รายการ';
  END IF;

  v_is_super := vehicleapp.fn_is_vehicle_superadmin();

  IF p_activity_type = 'RESTORE_NORMAL' AND NOT v_is_super THEN
    RAISE EXCEPTION 'เฉพาะผู้ดูแลระบบสูงสุด (SuperAdmin) เท่านั้นที่สามารถคืนสถานะกลับเป็นปกติได้' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(pd.full_name, u.username, 'ผู้ใช้งาน')
  INTO v_actor_name
  FROM public.users u
  LEFT JOIN public.v_personnel_directory pd ON pd.id = u.personnel_id
  WHERE u.id = v_uid;
  v_actor_name := COALESCE(v_actor_name, 'ผู้ใช้งาน');

  v_label := CASE p_activity_type
    WHEN 'TAX_RENEWAL' THEN 'ต่ออายุภาษี'
    WHEN 'MAINTENANCE_SEND' THEN 'รายงานการซ่อมบำรุง (ส่งซ่อม)'
    WHEN 'MAINTENANCE_COMPLETE' THEN 'รายงานการซ่อมบำรุง (รายงานผลการซ่อม)'
    WHEN 'DECOMMISSION' THEN 'ยุบสภาพรอจำหน่าย'
    WHEN 'DISPOSE' THEN 'จำหน่าย'
    WHEN 'RESTORE_NORMAL' THEN 'แก้ไขสถานะ (กลับเป็นปกติ)'
    ELSE NULL
  END;

  IF v_label IS NULL THEN
    RAISE EXCEPTION 'ประเภทรายการไม่ถูกต้อง: %', COALESCE(p_activity_type, 'NULL');
  END IF;

  FOREACH v_vid IN ARRAY v_unique_ids LOOP
    SELECT v.*, vt.is_vessel, vt.asset_category
    INTO v_rec
    FROM vehicleapp.vehicles v
    JOIN vehicleapp.vehicle_types vt ON vt.id = v.vehicle_type_id
    WHERE v.id = v_vid
    FOR UPDATE OF v;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ไม่พบข้อมูลยานพาหนะ: %', v_vid;
    END IF;

    IF NOT vehicleapp.fn_can_access_vehicle(v_rec.office_id, v_rec.department_id, v_rec.caretaker_personnel_id) THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ดำเนินการยานพาหนะรายการนี้: %', v_rec.vehicle_code USING ERRCODE = '42501';
    END IF;

    v_prev_status := vehicleapp.fn_compute_vehicle_status(
      v_rec.current_expiry_date,
      v_rec.is_under_maintenance,
      v_rec.status_code
    );

    -- Terminal status transition guards
    IF v_rec.status_code = 'DISPOSED' AND p_activity_type <> 'RESTORE_NORMAL' THEN
      RAISE EXCEPTION 'ยานพาหนะ % อยู่ในสถานะจำหน่ายแล้ว ต้องให้ผู้ดูแลระบบสูงสุดคืนสถานะก่อน', v_rec.vehicle_code;
    END IF;

    IF v_rec.status_code = 'DECOMMISSIONED' AND p_activity_type NOT IN ('DISPOSE', 'RESTORE_NORMAL') THEN
      RAISE EXCEPTION 'ยานพาหนะ % อยู่ในสถานะยุบสภาพรอจำหน่าย สามารถดำเนินการได้เฉพาะจำหน่ายหรือคืนสถานะ', v_rec.vehicle_code;
    END IF;

    IF p_activity_type = 'RESTORE_NORMAL' AND v_rec.status_code NOT IN ('DISPOSED', 'DECOMMISSIONED') THEN
      RAISE EXCEPTION 'ยานพาหนะ % ไม่ได้อยู่ในสถานะจำหน่ายหรือยุบสภาพรอจำหน่าย', v_rec.vehicle_code;
    END IF;

    IF p_activity_type = 'TAX_RENEWAL' AND p_expiry_date IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุวันสิ้นอายุใหม่สำหรับการต่ออายุภาษี';
    END IF;

    IF p_activity_type = 'TAX_RENEWAL' AND (v_rec.is_vessel OR v_rec.asset_category = 'VESSEL') AND COALESCE(trim(p_document_no), '') = '' THEN
      RAISE EXCEPTION 'กรุณาระบุเลขที่ใบอนุญาตเรือสำหรับ %', v_rec.vehicle_code;
    END IF;

    v_is_maint := v_rec.is_under_maintenance;
    v_new_expiry := v_rec.current_expiry_date;
    v_new_vessel_no := v_rec.vessel_license_no;
    v_new_license_no := v_rec.license_no;
    v_new_license_issue_date := v_rec.license_issue_date;
    v_new_license_doc_url := v_rec.license_doc_url;

    IF p_activity_type = 'TAX_RENEWAL' THEN
      v_new_expiry := p_expiry_date;
      IF v_rec.is_vessel OR v_rec.asset_category = 'VESSEL' THEN
        v_new_vessel_no := trim(p_document_no);
      ELSIF v_rec.asset_category = 'OTHER' THEN
        v_new_license_no := COALESCE(NULLIF(trim(p_document_no), ''), v_rec.license_no);
        v_new_license_issue_date := COALESCE(p_license_issue_date, p_start_date, v_rec.license_issue_date);
        v_new_license_doc_url := COALESCE(NULLIF(trim(p_file_url), ''), v_rec.license_doc_url);
      END IF;
      v_new_status := vehicleapp.fn_compute_vehicle_status(v_new_expiry, v_is_maint, 'NORMAL');
    ELSIF p_activity_type = 'MAINTENANCE_SEND' THEN
      v_is_maint := true;
      v_new_status := vehicleapp.fn_compute_vehicle_status(v_new_expiry, true, 'MAINTENANCE');
    ELSIF p_activity_type = 'MAINTENANCE_COMPLETE' THEN
      v_is_maint := false;
      v_new_status := vehicleapp.fn_compute_vehicle_status(v_new_expiry, false, 'NORMAL');
    ELSIF p_activity_type = 'DECOMMISSION' THEN
      v_is_maint := false;
      v_new_status := 'DECOMMISSIONED';
    ELSIF p_activity_type = 'DISPOSE' THEN
      v_is_maint := false;
      v_new_status := 'DISPOSED';
    ELSIF p_activity_type = 'RESTORE_NORMAL' THEN
      v_is_maint := false;
      v_new_status := vehicleapp.fn_compute_vehicle_status(v_new_expiry, false, 'NORMAL');
    END IF;

    INSERT INTO vehicleapp.vehicle_activities (
      vehicle_id, activity_type, activity_label_th, document_no,
      start_date, expiry_date, location, details, file_url, file_name,
      previous_status, new_status, recorded_by_user_id, recorded_by_name
    ) VALUES (
      v_vid, p_activity_type, v_label,
      COALESCE(NULLIF(trim(p_document_no), ''), CASE WHEN p_activity_type = 'TAX_RENEWAL' THEN 'ต่อภาษีประจำปี' ELSE '-' END),
      COALESCE(p_start_date, p_license_issue_date),
      p_expiry_date,
      NULLIF(trim(p_location), ''),
      NULLIF(trim(p_details), ''),
      NULLIF(trim(p_file_url), ''),
      NULLIF(trim(p_file_name), ''),
      v_prev_status, v_new_status, v_uid, v_actor_name
    );

    UPDATE vehicleapp.vehicles
    SET current_expiry_date = v_new_expiry,
        vessel_license_no = v_new_vessel_no,
        license_no = v_new_license_no,
        license_issue_date = v_new_license_issue_date,
        license_doc_url = v_new_license_doc_url,
        is_under_maintenance = v_is_maint,
        status_code = v_new_status,
        disposal_date = CASE
          WHEN p_activity_type = 'DISPOSE' THEN COALESCE(p_start_date, disposal_date, (now() AT TIME ZONE 'Asia/Bangkok')::date)
          WHEN p_activity_type = 'RESTORE_NORMAL' THEN NULL
          ELSE disposal_date
        END,
        latest_file_url = COALESCE(NULLIF(trim(p_file_url), ''), latest_file_url),
        updated_by = v_uid,
        updated_at = now()
    WHERE id = v_vid;

    v_count := v_count + 1;
  END LOOP;

  INSERT INTO vehicleapp.audit_logs (actor_user_id, actor_name, action, entity_type, entity_id, payload)
  VALUES (
    v_uid,
    v_actor_name,
    'RECORD_ACTIVITY_' || p_activity_type,
    'vehicle_activities',
    array_to_string(v_unique_ids, ','),
    jsonb_build_object('count', v_count, 'activity_type', p_activity_type)
  );

  RETURN jsonb_build_object(
    'success', true,
    'updated_count', v_count,
    'message', 'บันทึกรายการสำเร็จ ' || v_count || ' รายการ'
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Safe Transactional Data Reset RPC (`vehicleapp.fn_reset_transactional_data`)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION vehicleapp.fn_reset_transactional_data(
  p_confirm_phrase text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = vehicleapp, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor_name text;
  v_cnt_vehicles bigint := 0;
  v_cnt_activities bigint := 0;
  v_cnt_mpv bigint := 0;
  v_cnt_notif bigint := 0;
  v_cnt_audit bigint := 0;
  v_deleted jsonb;
BEGIN
  IF v_uid IS NULL OR NOT vehicleapp.fn_is_vehicle_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: เฉพาะผู้ดูแลระบบสูงสุด (SuperAdmin) เท่านั้นที่สามารถล้างข้อมูลได้' USING ERRCODE = '42501';
  END IF;

  IF trim(COALESCE(p_confirm_phrase, '')) <> 'ลบข้อมูล' THEN
    RAISE EXCEPTION 'คำยืนยันไม่ถูกต้อง กรุณาพิมพ์คำว่า "ลบข้อมูล" ให้ตรงกันทุกตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(pd.full_name, u.username, 'ผู้ดูแลระบบสูงสุด')
  INTO v_actor_name
  FROM public.users u
  LEFT JOIN public.v_personnel_directory pd ON pd.id = u.personnel_id
  WHERE u.id = v_uid;
  v_actor_name := COALESCE(v_actor_name, 'ผู้ดูแลระบบสูงสุด');

  -- Delete strictly transactional tables in vehicleapp (preserve vehicle_types & app_settings)
  DELETE FROM vehicleapp.vehicle_activities WHERE true;
  GET DIAGNOSTICS v_cnt_activities = ROW_COUNT;

  DELETE FROM vehicleapp.mooring_pole_vessels WHERE true;
  GET DIAGNOSTICS v_cnt_mpv = ROW_COUNT;

  DELETE FROM vehicleapp.vehicles WHERE true;
  GET DIAGNOSTICS v_cnt_vehicles = ROW_COUNT;

  DELETE FROM vehicleapp.notification_reads WHERE true;
  GET DIAGNOSTICS v_cnt_notif = ROW_COUNT;

  DELETE FROM vehicleapp.audit_logs WHERE true;
  GET DIAGNOSTICS v_cnt_audit = ROW_COUNT;

  -- Reset code sequences back to 1
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'vehicleapp'
      AND c.relname = 'seq_vehicle_code'
      AND c.relkind = 'S'
  ) THEN
    PERFORM setval('vehicleapp.seq_vehicle_code', 1, false);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'vehicleapp'
      AND c.relname = 'seq_activity_code'
      AND c.relkind = 'S'
  ) THEN
    PERFORM setval('vehicleapp.seq_activity_code', 1, false);
  END IF;

  v_deleted := jsonb_build_object(
    'vehicles', v_cnt_vehicles,
    'activities', v_cnt_activities,
    'mooring_pole_vessels', v_cnt_mpv,
    'notification_reads', v_cnt_notif,
    'audit_logs', v_cnt_audit
  );

  INSERT INTO vehicleapp.audit_logs (
    actor_user_id,
    actor_name,
    action,
    entity_type,
    entity_id,
    payload
  ) VALUES (
    v_uid,
    v_actor_name,
    'RESET_VEHICLEAPP_DATA',
    'system',
    'vehicleapp',
    jsonb_build_object(
      'deleted', v_deleted,
      'preserved', jsonb_build_array('vehicleapp.vehicle_types', 'vehicleapp.app_settings')
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'deleted', v_deleted
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Interactive `pg_cron` Toggle & Live Supabase Status RPCs
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

CREATE OR REPLACE FUNCTION vehicleapp.fn_get_daily_cron_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = vehicleapp, public, cron, pg_catalog
AS $$
DECLARE
  v_is_service boolean := (
    COALESCE(auth.role(), '') = 'service_role'
    OR (auth.uid() IS NULL AND COALESCE(auth.role(), '') = '' AND session_user = 'postgres')
  );
  v_ext_installed boolean := false;
  v_job_id bigint := NULL;
  v_schedule text := NULL;
  v_active boolean := false;
  v_command text := NULL;
  v_recent_runs jsonb := '[]'::jsonb;
BEGIN
  IF NOT v_is_service AND NOT vehicleapp.fn_is_vehicle_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: requires SuperAdmin role' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron'
  ) INTO v_ext_installed;

  IF NOT v_ext_installed THEN
    RETURN jsonb_build_object(
      'extension_installed', false,
      'enabled', false,
      'job_id', NULL,
      'schedule', NULL,
      'command', NULL,
      'recent_runs', '[]'::jsonb,
      'checked_at', now()
    );
  END IF;

  -- Check canonical job name first, with legacy fallback from migration 004
  EXECUTE $q$
    SELECT jobid, schedule, active, command
    FROM cron.job
    WHERE jobname IN ('vehicleapp_daily_refresh_statuses', 'vehicleapp-daily-status-refresh')
    ORDER BY (jobname = 'vehicleapp_daily_refresh_statuses') DESC, jobid DESC
    LIMIT 1
  $q$
  INTO v_job_id, v_schedule, v_active, v_command;

  IF v_job_id IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'runid', r.runid,
              'status', r.status,
              'return_message', r.return_message,
              'start_time', r.start_time,
              'end_time', r.end_time,
              'duration_ms', CASE
                WHEN r.start_time IS NOT NULL AND r.end_time IS NOT NULL
                THEN round(EXTRACT(EPOCH FROM (r.end_time - r.start_time)) * 1000)::bigint
                ELSE NULL
              END
            )
            ORDER BY r.start_time DESC NULLS LAST, r.runid DESC
          ),
          '[]'::jsonb
        )
        FROM (
          SELECT runid, status, return_message, start_time, end_time
          FROM cron.job_run_details
          WHERE jobid = $1::bigint
          ORDER BY start_time DESC NULLS LAST, runid DESC
          LIMIT 5
        ) r
      $q$
      INTO v_recent_runs
      USING v_job_id;
    EXCEPTION WHEN OTHERS THEN
      v_recent_runs := '[]'::jsonb;
    END;
  END IF;

  RETURN jsonb_build_object(
    'extension_installed', true,
    'enabled', (v_job_id IS NOT NULL AND COALESCE(v_active, false)),
    'job_id', v_job_id,
    'schedule', v_schedule,
    'command', v_command,
    'recent_runs', COALESCE(v_recent_runs, '[]'::jsonb),
    'checked_at', now()
  );
END;
$$;

CREATE OR REPLACE FUNCTION vehicleapp.fn_set_daily_cron_enabled(
  p_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = vehicleapp, public, cron, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_service boolean := (
    COALESCE(auth.role(), '') = 'service_role'
    OR (v_uid IS NULL AND COALESCE(auth.role(), '') = '' AND session_user = 'postgres')
  );
  v_actor_name text;
  v_ext_installed boolean := false;
  v_enable boolean := COALESCE(p_enabled, false);
  v_job_rec record;
  v_result jsonb;
BEGIN
  IF NOT v_is_service AND NOT vehicleapp.fn_is_vehicle_superadmin() THEN
    RAISE EXCEPTION 'Forbidden: เฉพาะผู้ดูแลระบบสูงสุด (SuperAdmin) เท่านั้นที่สามารถตั้งค่า pg_cron ได้' USING ERRCODE = '42501';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pg_cron'
  ) INTO v_ext_installed;

  IF NOT v_ext_installed THEN
    BEGIN
      CREATE EXTENSION IF NOT EXISTS pg_cron;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'ไม่สามารถเปิดใช้งานส่วนขยาย pg_cron ได้ กรุณาเปิดใช้งาน pg_cron ใน Supabase Dashboard (Database -> Extensions) ก่อน (%)' , SQLERRM;
    END;
  END IF;

  -- Remove any existing Vehicle App daily refresh jobs (canonical + legacy 004 name)
  FOR v_job_rec IN
    EXECUTE $q$
      SELECT jobid
      FROM cron.job
      WHERE jobname IN ('vehicleapp_daily_refresh_statuses', 'vehicleapp-daily-status-refresh')
    $q$
  LOOP
    EXECUTE 'SELECT cron.unschedule($1::bigint)' USING v_job_rec.jobid;
  END LOOP;

  IF v_enable THEN
    EXECUTE 'SELECT cron.schedule($1::text, $2::text, $3::text)'
    USING
      'vehicleapp_daily_refresh_statuses'::text,
      '0 17 * * *'::text,
      'SELECT vehicleapp.fn_refresh_vehicle_statuses();'::text;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT COALESCE(pd.full_name, u.username, 'ผู้ดูแลระบบสูงสุด')
    INTO v_actor_name
    FROM public.users u
    LEFT JOIN public.v_personnel_directory pd ON pd.id = u.personnel_id
    WHERE u.id = v_uid;
    v_actor_name := COALESCE(v_actor_name, 'ผู้ดูแลระบบสูงสุด');
  ELSE
    v_actor_name := 'system';
  END IF;

  INSERT INTO vehicleapp.audit_logs (
    actor_user_id,
    actor_name,
    action,
    entity_type,
    entity_id,
    payload
  ) VALUES (
    v_uid,
    v_actor_name,
    'TOGGLE_DAILY_CRON',
    'system',
    'vehicleapp_daily_refresh_statuses',
    jsonb_build_object(
      'enabled', v_enable,
      'schedule', CASE WHEN v_enable THEN '0 17 * * *' ELSE NULL END,
      'command', CASE WHEN v_enable THEN 'SELECT vehicleapp.fn_refresh_vehicle_statuses();' ELSE NULL END
    )
  );

  v_result := vehicleapp.fn_get_daily_cron_status();
  RETURN v_result;
END;
$$;

-- Keep legacy `fn_get_cron_status()` aligned with canonical & legacy job names
CREATE OR REPLACE FUNCTION vehicleapp.fn_get_cron_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = vehicleapp, public, cron, pg_catalog
AS $$
DECLARE
  v_status jsonb := vehicleapp.fn_get_daily_cron_status();
BEGIN
  RETURN jsonb_build_object(
    'installed', COALESCE((v_status->>'extension_installed')::boolean, false),
    'active', COALESCE((v_status->>'enabled')::boolean, false),
    'jobid', CASE WHEN v_status->>'job_id' IS NOT NULL THEN (v_status->>'job_id')::bigint ELSE NULL END,
    'jobname', 'vehicleapp_daily_refresh_statuses',
    'schedule', v_status->>'schedule'
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Enable Supabase Realtime on `vehicleapp.vehicles` & `vehicleapp.notification_reads`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles REPLICA IDENTITY FULL;
ALTER TABLE vehicleapp.notification_reads REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'vehicleapp'
        AND tablename = 'vehicles'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE vehicleapp.vehicles;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'vehicleapp'
        AND tablename = 'notification_reads'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE vehicleapp.notification_reads;
    END IF;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 7. Least-Privilege Grants
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION vehicleapp.fn_record_vehicle_activity(uuid[], text, text, date, date, text, text, text, text, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION vehicleapp.fn_reset_transactional_data(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION vehicleapp.fn_get_daily_cron_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION vehicleapp.fn_set_daily_cron_enabled(boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION vehicleapp.fn_get_cron_status() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION vehicleapp.fn_record_vehicle_activity(uuid[], text, text, date, date, text, text, text, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_reset_transactional_data(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_get_daily_cron_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_set_daily_cron_enabled(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION vehicleapp.fn_get_cron_status() TO authenticated, service_role;
