import { describe, expect, it, vi } from "vitest";
import {
  recordAdReferral,
  referralFromEvolution,
  referralFromMetaMessaging,
  referralFromMetaWhatsApp,
} from "./adReferral";

describe("referralFromMetaWhatsApp", () => {
  it("lê o referral do anúncio Click to WhatsApp", () => {
    const r = referralFromMetaWhatsApp({
      from: "5591999990000",
      id: "wamid.X",
      type: "text",
      text: { body: "Olá! Quero mais informações." },
      referral: {
        source_url: "https://fb.me/abc",
        source_id: "120210000000001",
        source_type: "ad",
        headline: "Apartamento 2 quartos",
        body: "Entrada facilitada",
        media_type: "image",
        image_url: "https://scontent.example/img.jpg",
        ctwa_clid: "ARAkLkA8rmlFeiCktEJQ",
      },
    });
    expect(r).toEqual({
      adId: "120210000000001",
      sourceType: "ad",
      sourceUrl: "https://fb.me/abc",
      headline: "Apartamento 2 quartos",
      body: "Entrada facilitada",
      mediaUrl: "https://scontent.example/img.jpg",
      ctwaClid: "ARAkLkA8rmlFeiCktEJQ",
    });
  });

  it("mensagem comum não tem anúncio", () => {
    expect(referralFromMetaWhatsApp({ id: "wamid.Y", type: "text", text: { body: "oi" } })).toBeNull();
    expect(referralFromMetaWhatsApp(null)).toBeNull();
    expect(referralFromMetaWhatsApp({ referral: {} })).toBeNull();
  });
});

describe("referralFromMetaMessaging", () => {
  it("referral do anúncio no evento do Messenger", () => {
    const evt = {
      sender: { id: "PSID1" },
      referral: {
        ref: "promo",
        ad_id: "6045246247433",
        source: "ADS",
        type: "OPEN_THREAD",
        ads_context_data: { ad_title: "Promoção de dezembro", photo_url: "https://img/1.jpg", post_id: "99" },
      },
    };
    expect(referralFromMetaMessaging(evt)).toEqual({
      adId: "6045246247433",
      sourceType: "ad",
      sourceUrl: "post:99",
      headline: "Promoção de dezembro",
      body: "promo",
      mediaUrl: "https://img/1.jpg",
      ctwaClid: null,
    });
  });

  it("referral dentro da mensagem do Instagram", () => {
    const msg = { mid: "aWdf1", text: "oi", referral: { source: "ADS", ad_id: "777", type: "OPEN_THREAD" } };
    const r = referralFromMetaMessaging({ message: msg }, msg);
    expect(r?.adId).toBe("777");
  });

  it("referral no postback do Começar", () => {
    const r = referralFromMetaMessaging({ postback: { referral: { source: "ADS", ad_id: "55" } } });
    expect(r?.adId).toBe("55");
  });

  it("link m.me e plugin do site não contam como anúncio", () => {
    expect(referralFromMetaMessaging({ referral: { source: "SHORTLINK", ref: "x" } })).toBeNull();
    expect(referralFromMetaMessaging({ referral: { source: "CUSTOMER_CHAT_PLUGIN" } })).toBeNull();
    expect(referralFromMetaMessaging({ message: { text: "oi" } }, { text: "oi" })).toBeNull();
  });

  it("anúncio sem id nem título ganha um nome padrão", () => {
    const r = referralFromMetaMessaging({ referral: { source: "ADS" } });
    expect(r?.headline).toBe("Anúncio sem identificação");
  });
});

describe("referralFromEvolution", () => {
  it("lê o externalAdReply do anúncio", () => {
    const data = {
      key: { remoteJid: "5591999990000@s.whatsapp.net" },
      message: {
        extendedTextMessage: {
          text: "Olá! Tenho interesse",
          contextInfo: {
            conversionSource: "FB_Ads",
            externalAdReply: {
              title: "Casa com piscina",
              body: "Agende sua visita",
              mediaType: "IMAGE",
              thumbnailUrl: "https://scontent.example/t.jpg",
              sourceType: "ad",
              sourceId: "120210000000002",
              sourceUrl: "https://www.instagram.com/p/abc/",
              ctwaClid: "Afd9",
            },
          },
        },
      },
    };
    expect(referralFromEvolution(data)).toEqual({
      adId: "120210000000002",
      sourceType: "ad",
      sourceUrl: "https://www.instagram.com/p/abc/",
      headline: "Casa com piscina",
      body: "Agende sua visita",
      mediaUrl: "https://scontent.example/t.jpg",
      ctwaClid: "Afd9",
    });
  });

  it("contextInfo no nível de data (Evolution v2)", () => {
    const r = referralFromEvolution({
      message: { conversation: "oi" },
      contextInfo: { externalAdReply: { sourceType: "ad", sourceId: "9", title: "X" } },
    });
    expect(r?.adId).toBe("9");
  });

  it("prévia de link comum não é anúncio", () => {
    const r = referralFromEvolution({
      message: {
        extendedTextMessage: {
          text: "olha https://site.com",
          contextInfo: { externalAdReply: { title: "Site", sourceUrl: "https://site.com" } },
        },
      },
    });
    expect(r).toBeNull();
    expect(referralFromEvolution({ message: { conversation: "oi" } })).toBeNull();
    expect(referralFromEvolution(undefined)).toBeNull();
  });

  it("só o conversionSource de anúncio: guarda sem identificação", () => {
    const r = referralFromEvolution({
      message: { extendedTextMessage: { text: "oi", contextInfo: { conversionSource: "FB_Ads" } } },
    });
    expect(r?.headline).toBe("Anúncio sem identificação");
    expect(r?.adId).toBeNull();
  });
});

describe("recordAdReferral", () => {
  const params = {
    clinicId: "c1",
    channel: "whatsapp" as const,
    provider: "meta" as const,
    externalUserId: "5591",
    contactId: "ct1",
    conversationId: "cv1",
    providerMessageId: "wamid.X",
    referral: null,
  };

  it("chama a RPC com os parâmetros", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    await recordAdReferral({ rpc }, params);
    expect(rpc).toHaveBeenCalledWith("ad_referral_record", {
      p_clinic_id: "c1",
      p_channel: "whatsapp",
      p_provider: "meta",
      p_external_user_id: "5591",
      p_contact_id: "ct1",
      p_conversation_id: "cv1",
      p_provider_message_id: "wamid.X",
      p_referral: null,
    });
  });

  it("erro da RPC não derruba a entrada", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(recordAdReferral({ rpc: vi.fn().mockRejectedValue(new Error("x")) }, params)).resolves.toBeUndefined();
    await expect(recordAdReferral({ rpc: vi.fn().mockResolvedValue({ error: { message: "y" } }) }, params)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
