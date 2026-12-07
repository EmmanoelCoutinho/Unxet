import { supabase } from "../lib/supabaseClient";
import type { PixKeyType } from "../lib/pixKey";

// Chaves Pix da empresa (tabela clinic_pix_keys). Todos veem; cadastrar e
// apagar exige pix.manage (o RLS confere).

export type PixKey = {
  id: string;
  clinicId: string;
  type: PixKeyType;
  key: string;
  holderName: string;
};

type PixKeyRow = {
  id: string;
  clinic_id: string;
  key_type: PixKeyType;
  key_value: string;
  holder_name: string;
};

const COLUMNS = "id, clinic_id, key_type, key_value, holder_name";

const mapPixKey = (row: PixKeyRow): PixKey => ({
  id: row.id,
  clinicId: row.clinic_id,
  type: row.key_type,
  key: row.key_value,
  holderName: row.holder_name,
});

export const listPixKeys = async (clinicId: string) => {
  const { data, error } = await supabase
    .from("clinic_pix_keys")
    .select(COLUMNS)
    .eq("clinic_id", clinicId)
    .order("created_at", { ascending: true });

  if (error) throw error;
  return ((data ?? []) as PixKeyRow[]).map(mapPixKey);
};

/** A chave já vem normalizada (normalizePixKey) */
export const createPixKey = async (params: {
  clinicId: string;
  type: PixKeyType;
  key: string;
  holderName: string;
}) => {
  const { data, error } = await supabase
    .from("clinic_pix_keys")
    .insert({
      clinic_id: params.clinicId,
      key_type: params.type,
      key_value: params.key,
      holder_name: params.holderName.trim(),
    })
    .select(COLUMNS)
    .single();

  if (error) throw error;
  return mapPixKey(data as PixKeyRow);
};

export const deletePixKey = async (params: { clinicId: string; id: string }) => {
  const { error } = await supabase
    .from("clinic_pix_keys")
    .delete()
    .eq("id", params.id)
    .eq("clinic_id", params.clinicId);

  if (error) throw error;
};
