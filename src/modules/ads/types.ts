export type AdChannel = "whatsapp" | "instagram" | "messenger";

/** Anúncio que trouxe o cliente (linha de ad_referrals). */
export type AdReferralSummary = {
  id: string;
  channel: AdChannel;
  adId: string | null;
  headline: string | null;
  sourceUrl: string | null;
  mediaUrl: string | null;
  createdAt: string;
};

export type AdReportRow = {
  key: string;
  adId: string | null;
  headline: string | null;
  sourceUrl: string | null;
  mediaUrl: string | null;
  sourceType: string | null;
  channels: AdChannel[];
  leads: number;
  deals: number;
  won: number;
  lost: number;
  wonValue: number;
};

export type AdReport = {
  totals: { leads: number; deals: number; won: number; lost: number; wonValue: number };
  ads: AdReportRow[];
};
