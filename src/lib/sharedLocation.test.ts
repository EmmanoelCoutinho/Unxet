import { describe, expect, it } from "vitest";
import {
  buildSharedLocation,
  isShortMapsLink,
  locationCardFromMessage,
  parseCoordinates,
  sharedLocationFromMessage,
  sharedLocationText,
} from "./sharedLocation";
import {
  parseSharedLocation,
  sharedLocationText as serverLocationText,
} from "../../supabase/functions/_shared/sharedLocation";

describe("parseCoordinates", () => {
  it.each([
    ["-1.4558, -48.4902", -1.4558, -48.4902],
    ["-1.4558,-48.4902", -1.4558, -48.4902],
    ["https://www.google.com/maps/place/Teatro+da+Paz/@-1.4529531,-48.4955326,17z/data=x", -1.452953, -48.495533],
    ["https://maps.google.com/?q=-23.5505,-46.6333", -23.5505, -46.6333],
    ["https://www.google.com/maps/search/?api=1&query=-23.5505%2C-46.6333", -23.5505, -46.6333],
    ["https://www.google.com/maps/place/X/data=!3d-1.4529531!4d-48.4955326", -1.452953, -48.495533],
  ])("%s", (value, latitude, longitude) => {
    expect(parseCoordinates(value)).toEqual({ latitude, longitude });
  });

  it.each(["", "Rua das Flores, 10", "https://maps.app.goo.gl/AbCdEf", "200, 10", "0, 0", "1,5,2"])(
    "%s não tem coordenadas válidas",
    (value) => {
      expect(parseCoordinates(value)).toBeNull();
    },
  );
});

describe("texto da localização", () => {
  it("o app e a edge function gravam o mesmo texto", () => {
    const raw = { latitude: -1.4558123456, longitude: -48.4902, name: "  Nossa   loja ", address: "Av. Nazaré, 100" };
    const app = buildSharedLocation(raw)!;
    const server = parseSharedLocation(raw)!;
    expect(app).toEqual(server);
    expect(sharedLocationText(app)).toBe(serverLocationText(server));
    expect(sharedLocationText(app)).toBe(
      "📍 Localização: Nossa loja - Av. Nazaré, 100\nhttps://maps.google.com/?q=-1.455812,-48.4902",
    );
  });

  it("sem nome nem endereço", () => {
    expect(sharedLocationText(buildSharedLocation({ latitude: 1, longitude: 2 })!)).toBe(
      "📍 Localização\nhttps://maps.google.com/?q=1,2",
    );
  });

  it("a edge function recusa coordenada inválida", () => {
    expect(parseSharedLocation({ latitude: "abc", longitude: 1 })).toBeNull();
    expect(parseSharedLocation({ latitude: 95, longitude: 1 })).toBeNull();
    expect(parseSharedLocation(null)).toBeNull();
  });
});

describe("vírgula decimal", () => {
  it.each([
    ["-1,4558, -48,4902", -1.4558, -48.4902],
    ["-1,4558,-48,4902", -1.4558, -48.4902],
    ["-1,4558; -48,4902", -1.4558, -48.4902],
    ["-1,4558 -48,4902", -1.4558, -48.4902],
  ])("%s", (value, latitude, longitude) => {
    expect(parseCoordinates(value)).toEqual({ latitude, longitude });
  });
});

describe("sharedLocationFromMessage (Reenviar)", () => {
  it("usa nome e endereço da resposta da Evolution", () => {
    const location = buildSharedLocation({
      latitude: -1.4558,
      longitude: -48.4902,
      name: "Loja - Centro",
      address: "Av. Nazaré, 100",
    })!;
    const payload = {
      message: { locationMessage: { name: "Loja - Centro", address: "Av. Nazaré, 100" } },
    };
    expect(sharedLocationFromMessage(sharedLocationText(location), payload)).toEqual(location);
  });

  it("sem payload, o lugar inteiro vira o nome", () => {
    expect(
      sharedLocationFromMessage("📍 Localização: Loja - Av. Nazaré\nhttps://maps.google.com/?q=1,2"),
    ).toEqual({ latitude: 1, longitude: 2, name: "Loja - Av. Nazaré", address: undefined });
    expect(sharedLocationFromMessage("📍 Localização\nhttps://maps.google.com/?q=1,2")).toEqual({
      latitude: 1,
      longitude: 2,
      name: undefined,
      address: undefined,
    });
  });

  it("texto comum não é localização", () => {
    expect(sharedLocationFromMessage("Segue o mapa: https://maps.google.com/?q=1,2")).toBeNull();
    expect(sharedLocationFromMessage("")).toBeNull();
  });
});

describe("link curto do Google Maps", () => {
  it("reconhece o link curto", () => {
    expect(isShortMapsLink("https://maps.app.goo.gl/AbCdEf123")).toBe(true);
    expect(isShortMapsLink("https://goo.gl/maps/AbC")).toBe(true);
    expect(isShortMapsLink("https://www.google.com/maps/@-1,-48,17z")).toBe(false);
    expect(isShortMapsLink("-1.45, -48.49")).toBe(false);
  });

  it("acha as coordenadas no destino do link curto", () => {
    expect(parseCoordinates("https://www.google.com/maps/search/-1.4558,+-48.4902?entry=tts")).toEqual({
      latitude: -1.4558,
      longitude: -48.4902,
    });
  });
});

describe("locationCardFromMessage", () => {
  it("nome e endereço do texto (o nome vem antes do primeiro hífen)", () => {
    expect(
      locationCardFromMessage(
        "📍 Localização: Loja Centro - Av. Paulista, 1000 - São Paulo\nhttps://maps.google.com/?q=-23.5631,-46.6544",
      ),
    ).toEqual({
      latitude: -23.5631,
      longitude: -46.6544,
      name: "Loja Centro",
      address: "Av. Paulista, 1000 - São Paulo",
      live: false,
    });
  });

  it("nome e endereço separados pela mensagem original do WhatsApp", () => {
    const payload = {
      data: { message: { locationMessage: { name: "Loja Centro - Matriz", address: "Av. Paulista, 1000" } } },
    };
    expect(
      locationCardFromMessage(
        "📍 Localização: Loja Centro - Matriz - Av. Paulista, 1000\nhttps://maps.google.com/?q=-23.5631,-46.6544",
        payload,
      ),
    ).toMatchObject({ name: "Loja Centro - Matriz", address: "Av. Paulista, 1000" });
  });

  it("só o ponto, sem nome", () => {
    expect(locationCardFromMessage("📍 Localização\nhttps://maps.google.com/?q=-1.4558,-48.4902")).toEqual({
      latitude: -1.4558,
      longitude: -48.4902,
      name: undefined,
      address: undefined,
      live: false,
    });
  });

  it("localização em tempo real", () => {
    expect(
      locationCardFromMessage("📍 Localização em tempo real\nhttps://maps.google.com/?q=-23.5505,-46.6333"),
    ).toMatchObject({ live: true, latitude: -23.5505 });
  });

  it("o texto que o app grava ao enviar volta igual", () => {
    const sent = buildSharedLocation({ latitude: -1.4558, longitude: -48.4902, name: "Nossa loja", address: "Av. Nazaré, 100" });
    if (!sent) throw new Error("localização inválida");
    expect(locationCardFromMessage(sharedLocationText(sent))).toEqual({ ...sent, live: false });
  });

  it("sem o link do mapa não é cartão", () => {
    expect(locationCardFromMessage("📍 Localização: Loja Centro")).toBeNull();
    expect(locationCardFromMessage("Estou chegando\nhttps://maps.google.com/?q=-23.5505,-46.6333")).toBeNull();
  });
});
