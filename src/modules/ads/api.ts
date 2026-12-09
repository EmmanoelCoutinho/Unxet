import { supabase } from "../../lib/supabaseClient";
import type { AdReferralSummary, AdReport } from "./types";
import { mapAdReferral, mapAdReport } from "./utils";

export const AD_REFERRAL_SELECT = "id, channel, ad_id, headline, source_url, media_url, created_at";

/** Último anúncio que trouxe o cliente para esta conversa. */
export const fetchConversationAdReferral = async (conversationId: string): Promise<AdReferralSummary | null> => {
  const { data, error } = await supabase
    .from("ad_referrals")
    .select(AD_REFERRAL_SELECT)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? mapAdReferral(data) : null;
};

export const fetchAdReport = async (clinicId: string, start: Date, end: Date): Promise<AdReport> => {
  const { data, error } = await supabase.rpc("ad_report", {
    p_clinic_id: clinicId,
    p_start: start.toISOString(),
    p_end: end.toISOString(),
  });
  if (error) throw error;
  return mapAdReport(data);
};
