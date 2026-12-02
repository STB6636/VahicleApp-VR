-- =============================================================================
-- Vehicle App — Migration 009: Multi-Photo Support (`photo_urls` JSONB)
-- Schema: vehicleapp (ZERO DDL changes to `public` schema)
--
-- Features:
--   1. Add `photo_urls` (jsonb NOT NULL DEFAULT '[]'::jsonb) on `vehicleapp.vehicles`
--      with idempotent CHECK constraint `chk_vehicles_photo_urls_array` ensuring
--      `jsonb_typeof(photo_urls) = 'array'`.
--   2. Backfill existing `vehicleapp.vehicles` rows where `photo_url` is non-empty
--      and `photo_urls` is empty.
--   3. Recreate `vehicleapp.v_vehicles_enriched` (`CREATE OR REPLACE VIEW ...
--      WITH (security_invoker = true)`) preserving 100% of 008 columns and
--      appending `v.photo_urls`.
--   4. Grant SELECT on `vehicleapp.v_vehicles_enriched` to `authenticated` and
--      `service_role`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Add `photo_urls` column and CHECK constraint on `vehicleapp.vehicles`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles
  ADD COLUMN IF NOT EXISTS photo_urls jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_vehicles_photo_urls_array'
      AND conrelid = 'vehicleapp.vehicles'::regclass
  ) THEN
    ALTER TABLE vehicleapp.vehicles
      ADD CONSTRAINT chk_vehicles_photo_urls_array
      CHECK (jsonb_typeof(photo_urls) = 'array');
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Backfill `photo_urls` from legacy `photo_url` when `photo_urls` is empty
-- -----------------------------------------------------------------------------
UPDATE vehicleapp.vehicles
SET photo_urls = jsonb_build_array(btrim(photo_url))
WHERE photo_url IS NOT NULL
  AND btrim(photo_url) <> ''
  AND jsonb_array_length(photo_urls) = 0;

-- -----------------------------------------------------------------------------
-- 3. Recreate `vehicleapp.v_vehicles_enriched` preserving all 008 columns + `photo_urls`
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vehicleapp.v_vehicles_enriched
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
