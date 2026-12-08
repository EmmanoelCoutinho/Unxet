import { describe, expect, it } from "vitest";
import { adChannelLabel, adLabel, adLink, conversionRate, mapAdReferral, mapAdReport } from "./utils";

describe("adLabel", () => {
  it("usa o título, senão o número do anúncio", () => {
    expect(adLabel({ headline: " Casa com piscina ", adId: "1" })).toBe("Casa com piscina");
    expect(adLabel({ headline: null, adId: "1202" })).toBe("Anúncio 1202");
    expect(adLabel({ headline: "  ", adId: null })).toBe("Anúncio");
  });
});

describe("adLink", () => {
  it("só aceita http(s)", () => {
    expect(adLink("https://fb.me/abc")).toBe("https://fb.me/abc");
    expect(adLink("post:99")).toBeNull();
    expect(adLink("javascript:alert(1)")).toBeNull();
    expect(adLink(null)).toBeNull();
  });
});

describe("mapAdReferral", () => {
  it("converte a linha do banco", () => {
    expect(
      mapAdReferral({
        id: "r1",
        channel: "instagram",
        ad_id: "9",
        headline: "X",
        source_url: null,
        media_url: "https://img",
        created_at: "2026-12-08T10:00:00Z",
      }),
    ).toEqual({
      id: "r1",
      channel: "instagram",
      adId: "9",
      headline: "X",
      sourceUrl: null,
      mediaUrl: "https://img",
      createdAt: "2026-12-08T10:00:00Z",
    });
  });

  it("vazio ou lista vazia vira null", () => {
    expect(mapAdReferral(null)).toBeNull();
    expect(mapAdReferral([])).toBeNull();
  });
});

describe("mapAdReport", () => {
  it("normaliza números que vêm como texto", () => {
    const r = mapAdReport({
      totals: { leads: "3", deals: 2, won: 1, lost: 0, wonValue: "1500.5" },
      ads: [{ key: "9", adId: "9", headline: "X", channels: ["whatsapp"], leads: 3, deals: 2, won: 1, lost: 0, wonValue: 1500.5 }],
    });
    expect(r.totals).toEqual({ leads: 3, deals: 2, won: 1, lost: 0, wonValue: 1500.5 });
    expect(r.ads[0]).toMatchObject({ key: "9", channels: ["whatsapp"], wonValue: 1500.5, sourceUrl: null });
  });

  it("resposta vazia não quebra", () => {
    expect(mapAdReport(null)).toEqual({ totals: { leads: 0, deals: 0, won: 0, lost: 0, wonValue: 0 }, ads: [] });
  });
});

describe("conversionRate e adChannelLabel", () => {
  it("taxa de conversão", () => {
    expect(conversionRate(1, 4)).toBe(0.25);
    expect(conversionRate(0, 0)).toBeNull();
  });
  it("nome do canal", () => {
    expect(adChannelLabel("whatsapp")).toBe("WhatsApp");
    expect(adChannelLabel("instagram")).toBe("Instagram");
  });
});
