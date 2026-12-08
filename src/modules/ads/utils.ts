import type { AdChannel, AdReferralSummary, AdReport, AdReportRow } from "./types";

const CHANNEL_LABEL: Record<AdChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
};

export const adChannelLabel = (channel: string) => CHANNEL_LABEL[channel as AdChannel] ?? channel;

/** Nome que aparece para o anúncio: título, senão o número dele. */
export const adLabel = (ad: { headline: string | null; adId: string | null }) => {
  const headline = ad.headline?.trim();
  if (headline) return headline;
  if (ad.adId?.trim()) return `Anúncio ${ad.adId.trim()}`;
  return "Anúncio";
};

/** Link do anúncio ou do post, só se for http(s). */
export const adLink = (url: string | null | undefined) => {
  const u = url?.trim();
  if (!u) return null;
  try {
    const parsed = new URL(u);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
};

export const mapAdReferral = (row: any): AdReferralSummary | null => {
  const r = Array.isArray(row) ? row[0] : row;
  if (!r?.id) return null;
  return {
    id: r.id,
    channel: r.channel,
    adId: r.ad_id ?? null,
    headline: r.headline ?? null,
    sourceUrl: r.source_url ?? null,
    mediaUrl: r.media_url ?? null,
    createdAt: r.created_at,
  };
};

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const strOrNull = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export const mapAdReport = (raw: any): AdReport => {
  const totals = raw?.totals ?? {};
  const ads: AdReportRow[] = Array.isArray(raw?.ads)
    ? raw.ads.map((a: any) => ({
        key: String(a?.key ?? ""),
        adId: strOrNull(a?.adId),
        headline: strOrNull(a?.headline),
        sourceUrl: strOrNull(a?.sourceUrl),
        mediaUrl: strOrNull(a?.mediaUrl),
        sourceType: strOrNull(a?.sourceType),
        channels: Array.isArray(a?.channels) ? a.channels : [],
        leads: num(a?.leads),
        deals: num(a?.deals),
        won: num(a?.won),
        lost: num(a?.lost),
        wonValue: num(a?.wonValue),
      }))
    : [];
  return {
    totals: {
      leads: num(totals.leads),
      deals: num(totals.deals),
      won: num(totals.won),
      lost: num(totals.lost),
      wonValue: num(totals.wonValue),
    },
    ads,
  };
};

/** Porcentagem de leads que viraram venda (null sem leads). */
export const conversionRate = (won: number, leads: number) => (leads > 0 ? won / leads : null);
