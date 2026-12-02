-- =============================================================================
-- Vehicle App — Migration 007: Official Forms (แบบ ๑, แบบ ๒, แบบ ๖) Fields
-- Schema: vehicleapp (ZERO DDL changes to `public` schema)
--
-- Features:
--   1. Vehicle Usage Type (`vehicle_usage_type`: 'POSITION' | 'CENTRAL') on
--      `vehicleapp.vehicles` for แบบ ๑ (รถประจำตำแหน่ง) & แบบ ๒ (ส่วนกลาง/รถรับรอง),
--      plus recreated `vehicleapp.v_vehicles_enriched` preserving 100% of 006 columns.
--   2. Maintenance detail fields (`odometer_km`, `repair_items`, `repair_cost`,
--      `remarks`) on `vehicleapp.vehicle_activities` for แบบ ๖ (ทะเบียนประวัติการซ่อมบำรุง).
--      Note: `[วันตรวจรับ]` in แบบ ๖ uses `start_date` of `MAINTENANCE_COMPLETE`.
--   3. Updated `vehicleapp.fn_record_vehicle_activity(...)` (14-arg signature;
--      explicitly drops 10-arg signature from 006 first to prevent PostgREST PGRST203).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Vehicle Usage Type (`POSITION` / `CENTRAL`) + `v_vehicles_enriched`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles
  ADD COLUMN IF NOT EXISTS vehicle_usage_type text NOT NULL DEFAULT 'CENTRAL';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_vehicles_usage_type'
      AND conrelid = 'vehicleapp.vehicles'::regclass
  ) THEN
    ALTER TABLE vehicleapp.vehicles
      ADD CONSTRAINT chk_vehicles_usage_type
      CHECK (vehicle_usage_type IN ('POSITION', 'CENTRAL'));
  END IF;
END $$;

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
  v.vehicle_usage_type,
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

-- -----------------------------------------------------------------------------
-- 2. Maintenance Fields on `vehicleapp.vehicle_activities` (for แบบ ๖)
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicle_activities
  ADD COLUMN IF NOT EXISTS odometer_km integer,
  ADD COLUMN IF NOT EXISTS repair_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS repair_cost numeric(12,2),
  ADD COLUMN IF NOT EXISTS remarks text;

-- -----------------------------------------------------------------------------
-- 3. Update `vehicleapp.fn_record_vehicle_activity` (14-arg signature)
-- -----------------------------------------------------------------------------
-- CRITICAL: Drop old 10-argument signature from migration 006 first so PostgREST
-- does not hit PGRST203 RPC overload ambiguity.
DROP FUNCTION IF EXISTS vehicleapp.fn_record_vehicle_activity(
  uuid[], text, text, date, date, text, text, text, text, date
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
  p_license_issue_date date DEFAULT NULL,
  p_odometer_km integer DEFAULT NULL,
  p_repair_items jsonb DEFAULT '[]'::jsonb,
  p_repair_cost numeric DEFAULT NULL,
  p_remarks text DEFAULT NULL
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
  v_repair_items jsonb;
  v_repair_cost numeric(12,2);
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

  -- Normalize repair_items & compute effective repair_cost
  v_repair_items := CASE
    WHEN p_repair_items IS NOT NULL AND jsonb_typeof(p_repair_items) = 'array' THEN p_repair_items
    ELSE '[]'::jsonb
  END;

  IF p_repair_cost IS NOT NULL THEN
    v_repair_cost := round(p_repair_cost::numeric, 2);
  ELSIF jsonb_typeof(v_repair_items) = 'array' AND jsonb_array_length(v_repair_items) > 0 THEN
    SELECT round(
      COALESCE(
        SUM(
          CASE
            WHEN trim(COALESCE(elem->>'amount', '')) ~ '^-?[0-9]+(\.[0-9]+)?$'
              THEN trim(elem->>'amount')::numeric
            ELSE 0
          END
        ),
        0
      ),
      2
    )
    INTO v_repair_cost
    FROM jsonb_array_elements(v_repair_items) AS elem;
  ELSE
    v_repair_cost := NULL;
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
      odometer_km, repair_items, repair_cost, remarks,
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
      p_odometer_km,
      v_repair_items,
      v_repair_cost,
      NULLIF(trim(p_remarks), ''),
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
-- 4. Least-Privilege Grants
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION vehicleapp.fn_record_vehicle_activity(
  uuid[], text, text, date, date, text, text, text, text, date,
  integer, jsonb, numeric, text
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION vehicleapp.fn_record_vehicle_activity(
  uuid[], text, text, date, date, text, text, text, text, date,
  integer, jsonb, numeric, text
) TO authenticated, service_role;
