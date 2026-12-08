/**
 * Anúncio que trouxe o cliente.
 *
 * A Meta avisa no próprio webhook quando a conversa começou por um anúncio:
 *  - WhatsApp oficial: `message.referral` (Click to WhatsApp)
 *  - Instagram/Messenger: `referral` no evento, na mensagem ou no postback
 *    (`source: "ADS"`, `ad_id`, `ads_context_data`)
 *  - WhatsApp por QR (Evolution/Baileys): `contextInfo.externalAdReply`
 *    com `ctwaClid`/`sourceType: "ad"`. Como a conexão não é oficial, nem
 *    sempre vem.
 *
 * Aqui só se lê o payload; quem grava é a RPC `ad_referral_record`.
 */

export type AdReferral = {
  adId: string | null;
  sourceType: string | null;
  sourceUrl: string | null;
  headline: string | null;
  body: string | null;
  mediaUrl: string | null;
  ctwaClid: string | null;
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function str(v: unknown): string | null {
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function finish(r: AdReferral): AdReferral | null {
  return r.adId || r.sourceUrl || r.headline || r.ctwaClid ? r : null;
}

/** WhatsApp oficial: `messages[].referral`. */
export function referralFromMetaWhatsApp(message: unknown): AdReferral | null {
  if (!isObj(message) || !isObj(message.referral)) return null;
  const r = message.referral;
  return finish({
    adId: str(r.source_id),
    sourceType: str(r.source_type),
    sourceUrl: str(r.source_url),
    headline: str(r.headline),
    body: str(r.body),
    mediaUrl: str(r.thumbnail_url) ?? str(r.image_url) ?? str(r.video_url),
    ctwaClid: str(r.ctwa_clid),
  });
}

/**
 * Instagram/Messenger. `event` é o item de `entry.messaging[]`; `message` é
 * `event.message` (ou o item de `changes[].value.messages[]`).
 * Só conta como anúncio quando a origem é ADS ou vem o id do anúncio: o
 * mesmo `referral` também aparece em link m.me e no plugin de chat do site.
 */
export function referralFromMetaMessaging(event: unknown, message?: unknown): AdReferral | null {
  const candidates: unknown[] = [];
  if (isObj(message)) candidates.push(message.referral);
  if (isObj(event)) {
    candidates.push(event.referral);
    if (isObj(event.postback)) candidates.push(event.postback.referral);
    if (isObj(event.message)) candidates.push(event.message.referral);
  }
  for (const c of candidates) {
    if (!isObj(c)) continue;
    const source = str(c.source)?.toUpperCase() ?? null;
    const adId = str(c.ad_id);
    if (source !== "ADS" && !adId) continue;
    const ctx = isObj(c.ads_context_data) ? c.ads_context_data : {};
    const postId = str(ctx.post_id);
    return {
      adId,
      sourceType: "ad",
      sourceUrl: str(c.source_url) ?? (postId ? `post:${postId}` : null),
      headline: str(ctx.ad_title) ?? (adId ? null : "Anúncio sem identificação"),
      body: str(c.ref),
      mediaUrl: str(ctx.photo_url) ?? str(ctx.video_url),
      ctwaClid: null,
    };
  }
  return null;
}

/** Junta os contextInfo que a Evolution pode mandar (v1 e v2). */
function evolutionContextInfos(data: Obj): Obj[] {
  const out: Obj[] = [];
  if (isObj(data.contextInfo)) out.push(data.contextInfo);
  const message = isObj(data.message) ? data.message : null;
  if (message) {
    if (isObj(message.contextInfo)) out.push(message.contextInfo);
    for (const value of Object.values(message)) {
      if (isObj(value) && isObj(value.contextInfo)) out.push(value.contextInfo);
    }
  }
  return out;
}

/**
 * WhatsApp por QR (Evolution). `data` é `body.data` do webhook.
 * O `externalAdReply` também aparece em prévia de link comum: só conta como
 * anúncio com sinal claro (ctwaClid, sourceType "ad", selo de anúncio ou
 * conversionSource de anúncio).
 */
export function referralFromEvolution(data: unknown): AdReferral | null {
  if (!isObj(data)) return null;
  for (const ctx of evolutionContextInfos(data)) {
    const ext = isObj(ctx.externalAdReply) ? ctx.externalAdReply : null;
    const conversionSource = str(ctx.conversionSource) ?? str(ctx.entryPointConversionSource);
    const ctwaClid = str(ext?.ctwaClid) ?? str(ctx.ctwaClid);
    const sourceType = str(ext?.sourceType);
    const isAd =
      !!ctwaClid ||
      sourceType?.toLowerCase() === "ad" ||
      ext?.showAdAttribution === true ||
      (!!conversionSource && /ads?\b|ctwa/i.test(conversionSource));
    if (!isAd) continue;
    return (
      finish({
        adId: str(ext?.sourceId),
        sourceType: sourceType ?? "ad",
        sourceUrl: str(ext?.sourceUrl),
        headline: str(ext?.title),
        body: str(ext?.body),
        mediaUrl: str(ext?.thumbnailUrl) ?? str(ext?.mediaUrl),
        ctwaClid,
      }) ?? {
        // Sabe-se que veio de anúncio, mas sem nenhum dado dele
        adId: null,
        sourceType: "ad",
        sourceUrl: null,
        headline: "Anúncio sem identificação",
        body: null,
        mediaUrl: null,
        ctwaClid: null,
      }
    );
  }
  return null;
}

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
};

export type RecordAdReferralParams = {
  clinicId: string;
  channel: "whatsapp" | "instagram" | "messenger";
  provider: "meta" | "evolution";
  externalUserId: string | null;
  contactId: string | null;
  conversationId: string | null;
  providerMessageId: string | null;
  referral: AdReferral | null;
};

/**
 * Grava o anúncio (ou liga à conversa um anúncio que chegou antes). Nunca
 * derruba a entrada da mensagem: erro só vai para o log.
 */
export async function recordAdReferral(supabase: RpcClient, p: RecordAdReferralParams): Promise<void> {
  try {
    const { error } = await supabase.rpc("ad_referral_record", {
      p_clinic_id: p.clinicId,
      p_channel: p.channel,
      p_provider: p.provider,
      p_external_user_id: p.externalUserId,
      p_contact_id: p.contactId,
      p_conversation_id: p.conversationId,
      p_provider_message_id: p.providerMessageId,
      p_referral: p.referral,
    });
    if (error) console.warn("[AD_REFERRAL_RECORD_ERROR]", JSON.stringify(error));
  } catch (err) {
    console.warn("[AD_REFERRAL_RECORD_ERROR]", String(err));
  }
}
