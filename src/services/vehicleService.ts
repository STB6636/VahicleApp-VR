import { supabase } from '@/lib/supabaseClient';
import { normalizeSuggestionText } from '@/lib/suggestionUtils';
import { isValidAssetCode, resolveVehiclePhotoUrls, stripAssetCodeDigits } from '@/lib/vehicleFormUtils';
import { useAuthStore } from '@/stores/useAuthStore';
import type {
  AppSettingRow,
  AssetCategory,
  AuditLogRow,
  CronStatusInfo,
  DailyCronStatus,
  MooringPoleLinkedVessel,
  NotificationReadRow,
  PortalPersonnelDirectoryRow,
  RecordActivityInput,
  RecordActivityResult,
  RepairLineItem,
  ResetTransactionalDataResult,
  UpdateActivityInput,
  VehicleActivityRow,
  VehicleEnrichedRow,
  VehicleTypeRow,
  VehicleTypeUpsertInput,
  VehicleUpsertInput,
} from '@/types/vehicle.types';

function resolveAssetCategory(input: { asset_category?: AssetCategory; is_vessel?: boolean }): AssetCategory {
  if (
    input.asset_category === 'CAR' ||
    input.asset_category === 'VESSEL' ||
    input.asset_category === 'OTHER'
  ) {
    return input.asset_category;
  }
  return input.is_vessel ? 'VESSEL' : 'CAR';
}

function defaultIconForCategory(category: AssetCategory): string {
  if (category === 'VESSEL') return 'fa-ship';
  if (category === 'OTHER') return 'fa-anchor';
  return 'fa-car-side';
}

function normalizeRepairItems(items?: RepairLineItem[] | null): RepairLineItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const description = String(item?.description ?? '').trim();
      const rawAmount = Number(item?.amount ?? 0);
      const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount * 100) / 100 : 0;
      return { description, amount };
    })
    .filter((item) => item.description.length > 0 || item.amount > 0);
}

function computeRepairCost(
  items: RepairLineItem[],
  explicitCost?: number | null
): number | null {
  if (explicitCost !== undefined && explicitCost !== null && Number.isFinite(Number(explicitCost))) {
    return Math.round(Number(explicitCost) * 100) / 100;
  }
  if (items.length > 0) {
    const sum = items.reduce((acc, it) => acc + (Number.isFinite(it.amount) ? it.amount : 0), 0);
    return Math.round(sum * 100) / 100;
  }
  return null;
}

function getCurrentActor(): { userId: string | null; actorName: string } {
  const { user, personnel } = useAuthStore.getState();
  return {
    userId: user?.id ?? null,
    actorName: personnel?.full_name || user?.username || 'ผู้ใช้งาน',
  };
}

function normalizeAssetCodeForDb(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  if (!isValidAssetCode(trimmed)) {
    throw new Error('เลขครุภัณฑ์ต้องเป็นตัวเลขครบ 25 หลัก');
  }
  return stripAssetCodeDigits(trimmed);
}

/**
 * Normalizes `photo_urls` and legacy `photo_url` for write paths (`createVehicle`,
 * `updateVehicle`, `updateVehicleAttachment`).
 *
 * - If `photo_urls` is an array (including `[]`), it is authoritative: clean/dedupe
 *   and sync `photo_url = cleaned[0] ?? null`.
 * - Else if `photo_url` is provided (including `null` or `""`), sync `photo_url`
 *   (trimmed or `null`) and `photo_urls = cleanedUrl ? [cleanedUrl] : []`.
 * - Else if `photo_urls === null` (explicitly null without `photo_url`), coerce to
 *   `photo_urls: [], photo_url: null` to satisfy the DB `NOT NULL` constraint.
 * - Else (both omitted / `undefined`), return `null` so partial updates leave photo
 *   columns untouched.
 */
function normalizePhotoFieldsForWrite(input: {
  photo_urls?: string[] | null;
  photo_url?: string | null;
}): { photo_urls: string[]; photo_url: string | null } | null {
  if (Array.isArray(input.photo_urls)) {
    const cleaned = resolveVehiclePhotoUrls({ photo_urls: input.photo_urls });
    return {
      photo_urls: cleaned,
      photo_url: cleaned[0] ?? null,
    };
  }
  if (input.photo_url !== undefined) {
    const cleanedUrl = typeof input.photo_url === 'string' ? input.photo_url.trim() || null : null;
    return {
      photo_url: cleanedUrl,
      photo_urls: cleanedUrl ? [cleanedUrl] : [],
    };
  }
  if (input.photo_urls === null) {
    return {
      photo_urls: [],
      photo_url: null,
    };
  }
  return null;
}

export const VEHICLE_TYPE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_]{0,29}$/;

export function isValidVehicleTypeCode(code: string): boolean {
  return VEHICLE_TYPE_CODE_REGEX.test(code.trim().toUpperCase());
}

function translatePgError(err: { code?: string; message?: string; details?: string }, fallback: string): string {
  if (err?.code === '23503') {
    return 'ไม่สามารถลบรายการนี้ได้ เนื่องจากมียานพาหนะใช้งานประเภทนี้อยู่ — แนะนำให้กดปิดใช้งานแทน';
  }
  if (err?.code === '23505') {
    const combined = `${err.message || ''} ${err.details || ''}`.toLowerCase();
    if (combined.includes('uq_vehicle_types_single_default')) {
      return 'ระบบอนุญาตให้มีประเภทยานพาหนะเริ่มต้นได้เพียง 1 รายการ กรุณาลองใหม่อีกครั้ง';
    }
    return 'รหัสประเภทยานพาหนะ (Code) นี้มีอยู่ในระบบแล้ว กรุณาใช้รหัสอื่น';
  }
  return err?.message || fallback;
}

async function writeAuditLog(
  action: string,
  entityType: string,
  entityId: string | null,
  payload: Record<string, unknown> = {}
): Promise<void> {
  const { userId, actorName } = getCurrentActor();
  try {
    await supabase.from('audit_logs').insert({
      actor_user_id: userId,
      actor_name: actorName,
      action,
      entity_type: entityType,
      entity_id: entityId,
      payload,
    });
  } catch {
    // Non-blocking audit log fallback
  }
}

export const vehicleService = {
  async listVehicles(): Promise<VehicleEnrichedRow[]> {
    const { data, error } = await supabase
      .from('v_vehicles_enriched')
      .select('*')
      .order('current_expiry_date', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as VehicleEnrichedRow[];
  },

  async listVehicleTypes(): Promise<VehicleTypeRow[]> {
    const { data, error } = await supabase
      .from('vehicle_types')
      .select('*')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('name_th', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as VehicleTypeRow[];
  },

  async listAllVehicleTypes(): Promise<VehicleTypeRow[]> {
    const { data, error } = await supabase
      .from('vehicle_types')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name_th', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as VehicleTypeRow[];
  },

  async saveVehicleType(input: VehicleTypeUpsertInput): Promise<VehicleTypeRow> {
    const normalizedCode = input.code.trim().toUpperCase();
    const normalizedName = input.name_th.trim();
    if (!normalizedCode || !normalizedName) {
      throw new Error('กรุณาระบุรหัส (Code) และชื่อประเภทยานพาหนะ (ภาษาไทย)');
    }
    if (!VEHICLE_TYPE_CODE_REGEX.test(normalizedCode)) {
      throw new Error('รหัสประเภท (Code) ต้องเป็นภาษาอังกฤษพิมพ์ใหญ่ ตัวเลข หรือ _ เท่านั้น (1-30 ตัวอักษร เช่น CAR, VAN, SPEED_BOAT)');
    }
    if (input.is_default && input.is_active === false) {
      throw new Error('ไม่สามารถตั้งประเภทยานพาหนะที่ปิดใช้งานเป็นค่าเริ่มต้นได้');
    }

    // Track previous default so we can safely restore it if the subsequent insert/update fails
    let prevDefaultId: string | null = null;
    if (input.is_default) {
      const { data: currentDef } = await supabase
        .from('vehicle_types')
        .select('id')
        .eq('is_default', true)
        .maybeSingle();
      prevDefaultId = (currentDef as { id?: string } | null)?.id ?? null;

      if (prevDefaultId && prevDefaultId !== input.id) {
        const { error: clearErr } = await supabase
          .from('vehicle_types')
          .update({ is_default: false })
          .eq('id', prevDefaultId);
        if (clearErr) {
          throw new Error(translatePgError(clearErr, 'ไม่สามารถเปลี่ยนค่าเริ่มต้นเดิมได้'));
        }
      }
    }

    const restorePrevDefault = async () => {
      if (prevDefaultId && prevDefaultId !== input.id) {
        await supabase.from('vehicle_types').update({ is_default: true }).eq('id', prevDefaultId);
      }
    };

    const assetCategory = resolveAssetCategory(input);
    const isVessel = assetCategory === 'VESSEL';

    const rowPayload = {
      code: normalizedCode,
      name_th: normalizedName,
      is_vessel: isVessel,
      asset_category: assetCategory,
      default_caretaker_position:
        normalizeSuggestionText(input.default_caretaker_position, 'thai') || null,
      icon_name: input.icon_name?.trim() || defaultIconForCategory(assetCategory),
      ...(input.sort_order != null ? { sort_order: input.sort_order } : {}),
      ...(input.is_active != null ? { is_active: input.is_active } : {}),
      ...(input.is_default != null ? { is_default: input.is_default } : {}),
    };

    if (input.id) {
      const { data, error } = await supabase
        .from('vehicle_types')
        .update(rowPayload)
        .eq('id', input.id)
        .select('*')
        .single();
      if (error) {
        await restorePrevDefault();
        throw new Error(translatePgError(error, 'ไม่สามารถแก้ไขประเภทยานพาหนะได้'));
      }
      const saved = data as VehicleTypeRow;
      await writeAuditLog('UPDATE_VEHICLE_TYPE', 'vehicle_types', saved.id, {
        code: saved.code,
        name_th: saved.name_th,
        is_vessel: saved.is_vessel,
        asset_category: saved.asset_category ?? assetCategory,
      });
      return saved;
    }

    const { data: existing } = await supabase
      .from('vehicle_types')
      .select('sort_order')
      .order('sort_order', { ascending: false })
      .limit(1);
    const nextOrder = Number((existing?.[0] as { sort_order?: number } | undefined)?.sort_order ?? 0) + 1;

    const { data, error } = await supabase
      .from('vehicle_types')
      .insert({
        ...rowPayload,
        sort_order: input.sort_order ?? nextOrder,
        is_active: input.is_active ?? true,
        is_default: input.is_default ?? false,
      })
      .select('*')
      .single();
    if (error) {
      await restorePrevDefault();
      throw new Error(translatePgError(error, 'ไม่สามารถเพิ่มประเภทยานพาหนะได้'));
    }
    const saved = data as VehicleTypeRow;
    await writeAuditLog('CREATE_VEHICLE_TYPE', 'vehicle_types', saved.id, {
      code: saved.code,
      name_th: saved.name_th,
      is_vessel: saved.is_vessel,
      asset_category: saved.asset_category ?? assetCategory,
    });
    return saved;
  },

  async saveVehicleTypesBatch(items: VehicleTypeUpsertInput[]): Promise<VehicleTypeRow[]> {
    const valid = items.filter((i) => i.code.trim() || i.name_th.trim());
    if (valid.length === 0) {
      throw new Error('กรุณากรอกข้อมูลประเภทยานพาหนะอย่างน้อย 1 รายการ');
    }

    const seenCodes = new Set<string>();
    for (let i = 0; i < valid.length; i++) {
      const code = valid[i].code.trim().toUpperCase();
      const name = valid[i].name_th.trim();
      if (!code || !name) {
        throw new Error(`แถวที่ ${i + 1}: กรุณากรอกให้ครบทั้งรหัส (Code) และชื่อภาษาไทย`);
      }
      if (!VEHICLE_TYPE_CODE_REGEX.test(code)) {
        throw new Error(`แถวที่ ${i + 1}: รหัส "${code}" ไม่ถูกต้อง (ใช้ A-Z, 0-9, _ เท่านั้น)`);
      }
      if (seenCodes.has(code)) {
        throw new Error(`พบรหัสซ้ำกันในชุดรายการ: "${code}"`);
      }
      seenCodes.add(code);
    }

    const { data: existing } = await supabase
      .from('vehicle_types')
      .select('sort_order')
      .order('sort_order', { ascending: false })
      .limit(1);
    let nextOrder = Number((existing?.[0] as { sort_order?: number } | undefined)?.sort_order ?? 0) + 1;

    const rows = valid.map((item) => {
      const assetCategory = resolveAssetCategory(item);
      return {
        code: item.code.trim().toUpperCase(),
        name_th: item.name_th.trim(),
        is_vessel: assetCategory === 'VESSEL',
        asset_category: assetCategory,
        default_caretaker_position:
          normalizeSuggestionText(item.default_caretaker_position, 'thai') || null,
        icon_name: item.icon_name?.trim() || defaultIconForCategory(assetCategory),
        sort_order: nextOrder++,
        is_active: true,
        is_default: false,
      };
    });

    const { data, error } = await supabase.from('vehicle_types').insert(rows).select('*');
    if (error) throw new Error(translatePgError(error, 'ไม่สามารถเพิ่มประเภทยานพาหนะแบบหลายรายการได้'));
    const saved = (data ?? []) as VehicleTypeRow[];
    await writeAuditLog('BATCH_CREATE_VEHICLE_TYPES', 'vehicle_types', null, {
      count: saved.length,
      codes: saved.map((s) => s.code),
    });
    return saved;
  },

  async reorderVehicleTypes(orderedIds: string[]): Promise<void> {
    for (let i = 0; i < orderedIds.length; i++) {
      const { error } = await supabase
        .from('vehicle_types')
        .update({ sort_order: i + 1 })
        .eq('id', orderedIds[i]);
      if (error) throw new Error(`สลับลำดับไม่สำเร็จ: ${error.message}`);
    }
    await writeAuditLog('REORDER_VEHICLE_TYPES', 'vehicle_types', null, {
      ordered_ids: orderedIds,
    });
  },

  async toggleVehicleTypeActive(id: string, isActive: boolean): Promise<void> {
    const { error } = await supabase
      .from('vehicle_types')
      .update({
        is_active: isActive,
        ...(isActive ? {} : { is_default: false }),
      })
      .eq('id', id);
    if (error) throw new Error(error.message);
    await writeAuditLog('TOGGLE_VEHICLE_TYPE_ACTIVE', 'vehicle_types', id, { is_active: isActive });
  },

  async setDefaultVehicleType(id: string): Promise<void> {
    const { data: currentDef } = await supabase
      .from('vehicle_types')
      .select('id')
      .eq('is_default', true)
      .maybeSingle();
    const prevDefaultId = (currentDef as { id?: string } | null)?.id ?? null;

    if (prevDefaultId && prevDefaultId !== id) {
      const { error: clearErr } = await supabase
        .from('vehicle_types')
        .update({ is_default: false })
        .eq('id', prevDefaultId);
      if (clearErr) throw new Error(translatePgError(clearErr, 'ไม่สามารถยกเลิกค่าเริ่มต้นเดิมได้'));
    }

    const { error } = await supabase
      .from('vehicle_types')
      .update({ is_default: true, is_active: true })
      .eq('id', id);
    if (error) {
      if (prevDefaultId && prevDefaultId !== id) {
        await supabase.from('vehicle_types').update({ is_default: true }).eq('id', prevDefaultId);
      }
      throw new Error(translatePgError(error, 'ไม่สามารถตั้งค่าเริ่มต้นได้'));
    }
    await writeAuditLog('SET_DEFAULT_VEHICLE_TYPE', 'vehicle_types', id, {});
  },

  async deleteVehicleType(id: string, meta?: { code?: string; name_th?: string }): Promise<void> {
    const { error } = await supabase.from('vehicle_types').delete().eq('id', id);
    if (error) throw new Error(translatePgError(error, 'ไม่สามารถลบประเภทยานพาหนะได้'));
    await writeAuditLog('DELETE_VEHICLE_TYPE', 'vehicle_types', id, {
      code: meta?.code ?? null,
      name_th: meta?.name_th ?? null,
    });
  },

  async createVehicle(input: VehicleUpsertInput): Promise<{ id: string; vehicle_code: string }> {
    const { userId } = getCurrentActor();
    const usageType = input.vehicle_usage_type === 'POSITION' ? 'POSITION' : 'CENTRAL';
    const normalizedAssetCode = normalizeAssetCodeForDb(input.asset_code);
    const normalizedPhotos = normalizePhotoFieldsForWrite({
      photo_urls: input.photo_urls,
      photo_url: input.photo_url,
    }) ?? { photo_urls: [], photo_url: null };
    const { division_id: _omittedDivisionId, ...vehicleFields } = input;
    void _omittedDivisionId;
    const { data, error } = await supabase
      .from('vehicles')
      .insert({
        ...vehicleFields,
        vehicle_usage_type: usageType,
        asset_code: normalizedAssetCode,
        photo_url: normalizedPhotos.photo_url,
        photo_urls: normalizedPhotos.photo_urls,
        created_by: userId,
        updated_by: userId,
      })
      .select('id, vehicle_code')
      .single();
    if (error) throw new Error(error.message);
    const created = data as { id: string; vehicle_code: string };
    await writeAuditLog('CREATE_VEHICLE', 'vehicles', created.id, {
      vehicle_code: created.vehicle_code,
      vehicle_usage_type: usageType,
      license_plate: input.license_plate,
      vessel_name: input.vessel_name,
      asset_name: input.asset_name ?? null,
      asset_code: normalizedAssetCode,
      status_code: input.status_code,
    });
    return created;
  },

  async updateVehicle(
    id: string,
    input: VehicleUpsertInput
  ): Promise<{ id: string; vehicle_code: string }> {
    const { userId } = getCurrentActor();
    const usageType = input.vehicle_usage_type === 'POSITION' ? 'POSITION' : 'CENTRAL';
    const { division_id: _omittedDivisionId, ...vehicleFields } = input;
    void _omittedDivisionId;
    const updatePayload: Record<string, unknown> = {
      ...vehicleFields,
      vehicle_usage_type: usageType,
      updated_by: userId,
    };
    if (input.asset_code !== undefined) {
      updatePayload.asset_code = normalizeAssetCodeForDb(input.asset_code);
    }
    const normalizedPhotos = normalizePhotoFieldsForWrite({
      photo_urls: input.photo_urls,
      photo_url: input.photo_url,
    });
    if (normalizedPhotos) {
      updatePayload.photo_urls = normalizedPhotos.photo_urls;
      updatePayload.photo_url = normalizedPhotos.photo_url;
    }
    const { data, error } = await supabase
      .from('vehicles')
      .update(updatePayload)
      .eq('id', id)
      .select('id, vehicle_code')
      .single();
    if (error) throw new Error(error.message);
    const updated = data as { id: string; vehicle_code: string };
    await writeAuditLog('UPDATE_VEHICLE', 'vehicles', updated.id, {
      vehicle_code: updated.vehicle_code,
      vehicle_usage_type: usageType,
      license_plate: input.license_plate,
      vessel_name: input.vessel_name,
      asset_name: input.asset_name ?? null,
      ...(input.asset_code !== undefined ? { asset_code: updatePayload.asset_code } : {}),
      status_code: input.status_code,
    });
    return updated;
  },

  async updateVehicleAttachment(
    id: string,
    attachment: {
      attachment_folder_id?: string | null;
      latest_file_url?: string | null;
      license_doc_url?: string | null;
      photo_url?: string | null;
      photo_urls?: string[] | null;
    }
  ): Promise<void> {
    const { userId } = getCurrentActor();
    const payload: Record<string, unknown> = {
      updated_by: userId,
    };
    if (attachment.attachment_folder_id !== undefined) {
      payload.attachment_folder_id = attachment.attachment_folder_id;
    }
    if (attachment.latest_file_url !== undefined) {
      payload.latest_file_url = attachment.latest_file_url;
    }
    if (attachment.license_doc_url !== undefined) {
      payload.license_doc_url = attachment.license_doc_url;
    }
    const normalizedPhotos = normalizePhotoFieldsForWrite({
      photo_urls: attachment.photo_urls,
      photo_url: attachment.photo_url,
    });
    if (normalizedPhotos) {
      payload.photo_urls = normalizedPhotos.photo_urls;
      payload.photo_url = normalizedPhotos.photo_url;
    }
    const { error } = await supabase
      .from('vehicles')
      .update(payload)
      .eq('id', id);
    if (error) throw new Error(error.message);
  },

  async syncMooringPoleVessels(
    mooringPoleId: string,
    items: MooringPoleLinkedVessel[]
  ): Promise<void> {
    const { error: delErr } = await supabase
      .from('mooring_pole_vessels')
      .delete()
      .eq('mooring_pole_id', mooringPoleId);
    if (delErr) throw new Error(`ไม่สามารถอัปเดตรายการเรือที่ผูกได้: ${delErr.message}`);

    const cleaned = (items ?? []).filter((item) => {
      if (item.vessel_vehicle_id && item.vessel_vehicle_id !== mooringPoleId) return true;
      return Boolean(item.vessel_name_manual?.trim() || item.vessel_license_no_manual?.trim());
    });

    if (cleaned.length > 0) {
      const rows = cleaned.map((item, idx) => {
        const linkedId =
          item.vessel_vehicle_id && item.vessel_vehicle_id !== mooringPoleId
            ? item.vessel_vehicle_id
            : null;
        return {
          mooring_pole_id: mooringPoleId,
          vessel_vehicle_id: linkedId,
          vessel_name_manual: linkedId ? null : item.vessel_name_manual?.trim() || null,
          vessel_license_no_manual: linkedId ? null : item.vessel_license_no_manual?.trim() || null,
          note: item.note?.trim() || null,
          sort_order: item.sort_order ?? idx + 1,
        };
      });

      const { error: insErr } = await supabase.from('mooring_pole_vessels').insert(rows);
      if (insErr) throw new Error(`ไม่สามารถบันทึกรายการเรือที่ผูกได้: ${insErr.message}`);
    }

    await writeAuditLog('SYNC_MOORING_POLE_VESSELS', 'mooring_pole_vessels', mooringPoleId, {
      linked_count: cleaned.length,
    });
  },

  async deleteVehicle(id: string, meta?: { vehicle_code?: string; vehicle_label?: string }): Promise<void> {
    const { error } = await supabase.from('vehicles').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await writeAuditLog('DELETE_VEHICLE', 'vehicles', id, {
      vehicle_code: meta?.vehicle_code ?? null,
      vehicle_label: meta?.vehicle_label ?? null,
    });
  },

  async listCaretakerCandidates(params: {
    officeId?: string | null;
    departmentId?: string | null;
  }): Promise<PortalPersonnelDirectoryRow[]> {
    if (!params.departmentId && !params.officeId) return [];
    const { data, error } = await supabase.rpc('fn_list_caretaker_candidates', {
      p_office_id: params.officeId || null,
      p_department_id: params.departmentId || null,
    });
    if (error) throw new Error(error.message);
    return (data ?? []) as PortalPersonnelDirectoryRow[];
  },

  async listRecentActivities(limit = 100, vehicleId?: string): Promise<VehicleActivityRow[]> {
    let query = supabase
      .from('vehicle_activities')
      .select('*')
      .order('recorded_at', { ascending: false })
      .limit(limit);
    if (vehicleId) {
      query = query.eq('vehicle_id', vehicleId);
    }
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data ?? []) as VehicleActivityRow[];
  },

  async listMaintenanceActivities(vehicleId?: string): Promise<VehicleActivityRow[]> {
    let query = supabase
      .from('vehicle_activities')
      .select('*')
      .in('activity_type', ['MAINTENANCE_SEND', 'MAINTENANCE_COMPLETE'])
      .order('start_date', { ascending: true })
      .order('recorded_at', { ascending: true });
    if (vehicleId) {
      query = query.eq('vehicle_id', vehicleId);
    }
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data ?? []) as VehicleActivityRow[];
  },

  async recordActivity(input: RecordActivityInput): Promise<RecordActivityResult> {
    const normalizedItems = normalizeRepairItems(input.repair_items);
    const effectiveCost = computeRepairCost(normalizedItems, input.repair_cost);
    const { data, error } = await supabase.rpc('fn_record_vehicle_activity', {
      p_vehicle_ids: input.vehicle_ids,
      p_activity_type: input.activity_type,
      p_document_no: input.document_no || null,
      p_start_date: input.start_date || null,
      p_expiry_date: input.expiry_date || null,
      p_location: input.location || null,
      p_details: input.details || null,
      p_file_url: input.file_url || null,
      p_file_name: input.file_name || null,
      p_license_issue_date: input.license_issue_date || null,
      p_odometer_km: input.odometer_km ?? null,
      p_repair_items: normalizedItems,
      p_repair_cost: effectiveCost,
      p_remarks: input.remarks?.trim() || null,
    });
    if (error) throw new Error(error.message);
    return data as RecordActivityResult;
  },

  async updateActivity(id: string, input: UpdateActivityInput): Promise<VehicleActivityRow> {
    const { userId, actorName } = getCurrentActor();
    const hasRepairItems = input.repair_items !== undefined;
    const normalizedItems = hasRepairItems ? normalizeRepairItems(input.repair_items) : undefined;
    const effectiveCost =
      input.repair_cost !== undefined || hasRepairItems
        ? computeRepairCost(normalizedItems ?? [], input.repair_cost)
        : undefined;

    const updatePayload: Record<string, unknown> = {
      document_no: input.document_no?.trim() || null,
      location: input.location?.trim() || null,
      details: input.details?.trim() || null,
      updated_by_user_id: userId,
      updated_by_name: actorName,
    };

    if (input.odometer_km !== undefined) {
      updatePayload.odometer_km = input.odometer_km;
    }
    if (hasRepairItems) {
      updatePayload.repair_items = normalizedItems;
    }
    if (effectiveCost !== undefined) {
      updatePayload.repair_cost = effectiveCost;
    }
    if (input.remarks !== undefined) {
      updatePayload.remarks = input.remarks?.trim() || null;
    }

    const { data, error } = await supabase
      .from('vehicle_activities')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    await writeAuditLog('UPDATE_ACTIVITY', 'vehicle_activities', id, {
      document_no: input.document_no,
      location: input.location,
      ...(input.odometer_km !== undefined ? { odometer_km: input.odometer_km } : {}),
      ...(effectiveCost !== undefined ? { repair_cost: effectiveCost } : {}),
    });
    return data as VehicleActivityRow;
  },

  async listNotificationReads(): Promise<NotificationReadRow[]> {
    const { userId } = getCurrentActor();
    if (!userId) return [];
    const { data, error } = await supabase
      .from('notification_reads')
      .select('*')
      .eq('user_id', userId)
      .order('read_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as NotificationReadRow[];
  },

  async markNotificationsRead(refKeys: string[]): Promise<void> {
    const { userId } = getCurrentActor();
    const unique = Array.from(new Set(refKeys.filter(Boolean)));
    if (!userId || unique.length === 0) return;

    const rows = unique.map((ref_key) => ({
      user_id: userId,
      ref_key,
    }));
    const { error } = await supabase
      .from('notification_reads')
      .upsert(rows, { onConflict: 'user_id,ref_key', ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  },

  async listSettings(): Promise<AppSettingRow[]> {
    const { data, error } = await supabase
      .from('app_settings')
      .select('*')
      .order('setting_group', { ascending: true })
      .order('key', { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []) as AppSettingRow[];
  },

  async updateSettings(
    updates: Array<{ key: string; value: string; description?: string; setting_group?: string }>
  ): Promise<void> {
    if (updates.length === 0) return;
    const { userId } = getCurrentActor();
    for (const item of updates) {
      const { error } = await supabase.from('app_settings').upsert(
        {
          key: item.key,
          value: item.value,
          ...(item.description ? { description: item.description } : {}),
          ...(item.setting_group ? { setting_group: item.setting_group } : {}),
          updated_by: userId,
        },
        { onConflict: 'key' }
      );
      if (error) throw new Error(`บันทึกค่า ${item.key} ไม่สำเร็จ: ${error.message}`);
    }
    await writeAuditLog('UPDATE_SETTINGS', 'app_settings', null, {
      keys: updates.map((u) => u.key),
    });
  },

  async refreshVehicleStatuses(): Promise<number> {
    const { data, error } = await supabase.rpc('fn_refresh_vehicle_statuses');
    if (error) throw new Error(error.message);
    const updated = Number(data ?? 0);
    await writeAuditLog('REFRESH_VEHICLE_STATUSES', 'vehicles', null, { updated_count: updated });
    return updated;
  },

  async listAuditLogs(limit = 100): Promise<AuditLogRow[]> {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as AuditLogRow[];
  },

  async getSchemaHealth(): Promise<{
    schema: string;
    healthy: boolean;
    vehicle_types_count: number;
    vehicles_count: number;
    activities_count: number;
    settings_count: number;
    checked_at: string;
  }> {
    const { data, error } = await supabase.rpc('fn_schema_health');
    if (error) throw new Error(error.message);
    return data;
  },

  async getCronStatus(): Promise<CronStatusInfo> {
    const { data, error } = await supabase.rpc('fn_get_cron_status');
    if (error) throw new Error(error.message);
    return data as CronStatusInfo;
  },

  async getDailyCronStatus(): Promise<DailyCronStatus> {
    const { data, error } = await supabase.schema('vehicleapp').rpc('fn_get_daily_cron_status');
    if (error) throw new Error(error.message);
    const raw = (data ?? {}) as Partial<DailyCronStatus>;
    return {
      extension_installed: Boolean(raw.extension_installed),
      enabled: Boolean(raw.enabled),
      job_id: raw.job_id ?? null,
      schedule: raw.schedule ?? null,
      command: raw.command ?? null,
      recent_runs: Array.isArray(raw.recent_runs) ? raw.recent_runs : [],
      checked_at: raw.checked_at || new Date().toISOString(),
    };
  },

  async setDailyCronEnabled(enabled: boolean): Promise<DailyCronStatus> {
    const { data, error } = await supabase
      .schema('vehicleapp')
      .rpc('fn_set_daily_cron_enabled', { p_enabled: enabled });
    if (error) throw new Error(error.message);
    const raw = (data ?? {}) as Partial<DailyCronStatus>;
    return {
      extension_installed: Boolean(raw.extension_installed),
      enabled: Boolean(raw.enabled),
      job_id: raw.job_id ?? null,
      schedule: raw.schedule ?? null,
      command: raw.command ?? null,
      recent_runs: Array.isArray(raw.recent_runs) ? raw.recent_runs : [],
      checked_at: raw.checked_at || new Date().toISOString(),
    };
  },

  async resetTransactionalData(confirmPhrase: string): Promise<ResetTransactionalDataResult> {
    const { data, error } = await supabase
      .schema('vehicleapp')
      .rpc('fn_reset_transactional_data', { p_confirm_phrase: confirmPhrase });
    if (error) throw new Error(error.message);
    return data as ResetTransactionalDataResult;
  },
};
