-- =============================================================================
-- Vehicle App — Migration 010: Drop Legacy `division_id` & Targeted Typo Cleanup
-- Schema: vehicleapp ONLY (ZERO DDL changes to `public` schema)
--
-- Features:
--   1. Drop `vehicleapp.v_vehicles_enriched` view so `division_id` can be dropped.
--   2. Drop unused `division_id` column from `vehicleapp.vehicles` (idempotent).
--   3. Recreate `vehicleapp.v_vehicles_enriched` (`WITH (security_invoker = true)`)
--      preserving 100% of all other Migration 009 columns (including `photo_urls`,
--      `linked_vessels`, `vehicle_usage_type`, `asset_code`, etc.), without
--      `division_id` / `division_name`.
--   4. Grant SELECT on `vehicleapp.v_vehicles_enriched` to `authenticated` and
--      `service_role`.
--   5. Targeted idempotent typo cleanup on `VH0007` (`TOYOYA` -> `TOYOTA`,
--      `FORTUNEER` -> `FORTUNER`).
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Drop dependent view before removing column
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS vehicleapp.v_vehicles_enriched;

-- -----------------------------------------------------------------------------
-- 2. Drop legacy `division_id` column on `vehicleapp.vehicles`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles
  DROP COLUMN IF EXISTS division_id;

-- -----------------------------------------------------------------------------
-- 3. Recreate `vehicleapp.v_vehicles_enriched` preserving all other 009 columns
-- -----------------------------------------------------------------------------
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
  v.asset_code,
  v.photo_url,
  v.remarks,
  COALESCE(lv.linked_vessels_count, 0)::integer AS linked_vessels_count,
  COALESCE(lv.linked_vessels, '[]'::jsonb) AS linked_vessels,
  v.created_at,
  v.updated_at,
  v.photo_urls
FROM vehicleapp.vehicles v
JOIN vehicleapp.vehicle_types vt ON vt.id = v.vehicle_type_id
LEFT JOIN public.org_units ou_off ON ou_off.id = v.office_id
LEFT JOIN public.org_units ou_dept ON ou_dept.id = v.department_id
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

-- -----------------------------------------------------------------------------
-- 4. Grant SELECT permissions on recreated view
-- -----------------------------------------------------------------------------
GRANT SELECT ON vehicleapp.v_vehicles_enriched TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Targeted test-data typo cleanup for VH0007
-- -----------------------------------------------------------------------------
UPDATE vehicleapp.vehicles
SET
  brand = CASE WHEN upper(trim(coalesce(brand, ''))) = 'TOYOYA' THEN 'TOYOTA' ELSE brand END,
  model = CASE WHEN upper(trim(coalesce(model, ''))) = 'FORTUNEER' THEN 'FORTUNER' ELSE model END
WHERE vehicle_code = 'VH0007'
  AND (
    upper(trim(coalesce(brand, ''))) = 'TOYOYA'
    OR upper(trim(coalesce(model, ''))) = 'FORTUNEER'
  );

COMMIT;
