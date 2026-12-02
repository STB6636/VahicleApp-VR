-- =============================================================================
-- Vehicle App — Migration 008: Vehicle Asset Code, Photo URL & Drive Setting
-- Schema: vehicleapp (ZERO DDL changes to `public` schema)
--
-- Features:
--   1. Add `asset_code` (25-digit asset code, nullable) & `photo_url` (Google
--      Drive URL for optional vehicle photo, nullable) on `vehicleapp.vehicles`
--      with CHECK constraint `chk_vehicles_asset_code_25`.
--   2. Backfill existing `vehicleapp.vehicles` rows:
--      - Normalize `license_plate` to hyphen format (e.g. `อขท 888` -> `อขท-888`,
--        `1อษ 1122` -> `1อษ-1122`, preserving `70-1234`).
--      - Uppercase & trim `brand` and `model`.
--   3. Recreate `vehicleapp.v_vehicles_enriched` preserving 100% of 007 columns
--      plus `v.asset_code` and `v.photo_url`.
--   4. Seed `vehicle_photo_folder_id` in `vehicleapp.app_settings`.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Add `asset_code` and `photo_url` to `vehicleapp.vehicles`
-- -----------------------------------------------------------------------------
ALTER TABLE vehicleapp.vehicles
  ADD COLUMN IF NOT EXISTS asset_code text,
  ADD COLUMN IF NOT EXISTS photo_url text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_vehicles_asset_code_25'
      AND conrelid = 'vehicleapp.vehicles'::regclass
  ) THEN
    ALTER TABLE vehicleapp.vehicles
      ADD CONSTRAINT chk_vehicles_asset_code_25
      CHECK (asset_code IS NULL OR asset_code ~ '^[0-9]{25}$');
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Backfill existing `vehicleapp.vehicles` rows to new standards
-- -----------------------------------------------------------------------------
-- 2a. Normalize `license_plate` to hyphen format:
--     1) trim & collapse internal whitespace
--     2) remove spaces around existing hyphens (`70 - 1234` -> `70-1234`)
--     3) remove space between leading digit(s) and Thai letters (`1 กก 8888` -> `1กก 8888`)
--     4) replace space between prefix and trailing digits with `-` (`อขท 888` -> `อขท-888`, `1อษ 1122` -> `1อษ-1122`, `70 1234` -> `70-1234`)
--     5) insert `-` when Thai letters directly touch trailing digits (`1กก8888` -> `1กก-8888`)
UPDATE vehicleapp.vehicles
SET license_plate = regexp_replace(
  regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(trim(license_plate), '\s+', ' ', 'g'),
        '\s*-\s*', '-', 'g'
      ),
      '^([0-9]+)\s+([ก-๛]+)', '\1\2'
    ),
    '^([0-9]*[ก-๛]+|[0-9]+)\s+([0-9]+)$', '\1-\2'
  ),
  '^([0-9]*[ก-๛]+)([0-9]+)$', '\1-\2'
)
WHERE license_plate IS NOT NULL
  AND trim(license_plate) <> '';

-- 2b. Uppercase & trim `brand` and `model`
UPDATE vehicleapp.vehicles
SET brand = upper(trim(brand))
WHERE brand IS NOT NULL
  AND brand <> upper(trim(brand));

UPDATE vehicleapp.vehicles
SET model = upper(trim(model))
WHERE model IS NOT NULL
  AND model <> upper(trim(model));

-- -----------------------------------------------------------------------------
-- 3. Recreate `vehicleapp.v_vehicles_enriched` (all 007 columns + asset_code, photo_url)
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
-- 4. Seed `vehicle_photo_folder_id` in `vehicleapp.app_settings`
-- -----------------------------------------------------------------------------
INSERT INTO vehicleapp.app_settings (key, value, description, setting_group) VALUES
  ('vehicle_photo_folder_id', '', 'โฟลเดอร์รูปยานพาหนะ (Google Drive Folder URL หรือ ID)', 'storage')
ON CONFLICT (key) DO NOTHING;
