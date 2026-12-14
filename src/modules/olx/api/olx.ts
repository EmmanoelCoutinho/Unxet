// OLX: conta conectada (Integrações) e anúncios dos imóveis (Catálogo).
// Quem fala com a OLX são as functions olx-connect e olx-ads; aqui o app só
// lê a situação guardada (olx_connections sem o acesso, olx_listings).
import { supabase } from "../../../lib/supabaseClient";

export type OlxConnection = {
  user_name: string | null;
  user_email: string | null;
  connected_at: string;
};

export type OlxListingStatus = "sending" | "published" | "refused" | "removing" | "removed" | "error";

export type OlxListing = {
  id: string;
  product_id: string;
  ad_id: string;
  status: OlxListingStatus;
  list_id: string | null;
  url: string | null;
  last_error: string | null;
  last_sent_at: string | null;
  last_checked_at: string | null;
  updated_at: string;
};

const LISTING_COLUMNS = "id, product_id, ad_id, status, list_id, url, last_error, last_sent_at, last_checked_at, updated_at";

/**
 * Erro de uma function da OLX. Quando o envio falha, a function também
 * devolve como o anúncio ficou guardado (listing), para a tela não mostrar a
 * situação antiga.
 */
export class OlxError extends Error {
  constructor(
    message: string,
    public listing?: OlxListing | null,
  ) {
    super(message);
  }
}

/** A edge function responde { error } com o motivo; o supabase-js só expõe o Response. */
const functionError = async (error: unknown, fallback: string) => {
  const response = (error as { context?: unknown })?.context;
  if (response instanceof Response) {
    const data = (await response
      .clone()
      .json()
      .catch(() => null)) as { error?: unknown; listing?: OlxListing | null } | null;
    if (typeof data?.error === "string" && data.error.trim()) {
      return new OlxError(data.error, data && "listing" in data ? data.listing : undefined);
    }
  }
  return new OlxError(fallback);
};

const invoke = async <T>(name: string, body: Record<string, unknown>, fallback: string): Promise<T> => {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) throw await functionError(error, fallback);
  return data as T;
};

export const fetchOlxConnection = async (clinicId: string): Promise<OlxConnection | null> => {
  const { data, error } = await supabase
    .from("olx_connections")
    .select("user_name, user_email, connected_at")
    .eq("clinic_id", clinicId)
    .maybeSingle();
  if (error) throw error;
  return (data as OlxConnection | null) ?? null;
};

/** Link de login da OLX (vale 10 minutos). */
export const startOlxConnect = async (clinicId: string) => {
  const data = await invoke<{ url?: string }>("olx-connect", { action: "start", clinicId }, "Não foi possível abrir o login da OLX.");
  if (!data?.url) throw new Error("Não foi possível abrir o login da OLX.");
  return data.url;
};

export const finishOlxConnect = (code: string, state: string) =>
  invoke<{ clinicId: string; userName: string | null; userEmail: string | null }>(
    "olx-connect",
    { action: "exchange", code, state },
    "Não foi possível conectar a OLX. Tente de novo.",
  );

export const disconnectOlx = (clinicId: string) =>
  invoke<{ ok: boolean }>("olx-connect", { action: "disconnect", clinicId }, "Não foi possível desconectar a OLX.");

/** Anúncios da empresa, por imóvel. */
export const fetchOlxListings = async (clinicId: string): Promise<Map<string, OlxListing>> => {
  const { data, error } = await supabase.from("olx_listings").select(LISTING_COLUMNS).eq("clinic_id", clinicId);
  if (error) throw error;
  return new Map(((data ?? []) as OlxListing[]).map((row) => [row.product_id, row]));
};

export type OlxAdAction = "publish" | "remove" | "status";

const FALLBACK: Record<OlxAdAction, string> = {
  publish: "Não foi possível enviar o anúncio para a OLX.",
  remove: "Não foi possível retirar o anúncio da OLX.",
  status: "Não foi possível consultar a OLX.",
};

export const olxAdAction = async (productId: string, action: OlxAdAction): Promise<OlxListing | null> => {
  const data = await invoke<{ listing?: OlxListing | null }>("olx-ads", { action, productId }, FALLBACK[action]);
  return data?.listing ?? null;
};

/** Situação em poucas palavras, para o selo do card e o modal. */
export const OLX_STATUS_LABEL: Record<OlxListingStatus, string> = {
  sending: "Enviado, aguardando a OLX",
  published: "No ar na OLX",
  refused: "Recusado pela OLX",
  removing: "Retirando da OLX",
  removed: "Retirado da OLX",
  error: "Não foi enviado",
};
