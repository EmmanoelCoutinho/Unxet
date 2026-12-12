import { describe, expect, it } from "vitest";
import { INSTAGRAM_FRAME, containRect, coverRect, instagramPhotoName } from "./instagramImage";

describe("instagramImage", () => {
  it("o quadro é 1080x1350 (4:5)", () => {
    expect(INSTAGRAM_FRAME).toEqual({ width: 1080, height: 1350 });
  });

  it("foto deitada cabe inteira pela largura, centralizada na altura", () => {
    const rect = containRect(4000, 3000);
    expect(rect.width).toBe(1080);
    expect(rect.height).toBe(810);
    expect(rect.x).toBe(0);
    expect(rect.y).toBe(270);
  });

  it("foto em pé mais alta que 4:5 cabe pela altura", () => {
    const rect = containRect(1000, 2000);
    expect(rect.height).toBe(1350);
    expect(rect.width).toBe(675);
    expect(rect.x).toBe(203);
    expect(rect.y).toBe(0);
  });

  it("o fundo cobre o quadro inteiro", () => {
    const rect = coverRect(4000, 3000);
    expect(rect.height).toBe(1350);
    expect(rect.width).toBe(1800);
    expect(rect.x).toBe(-360);
    expect(rect.y).toBe(0);
  });

  it("tamanho inválido não quebra", () => {
    expect(containRect(0, 0)).toEqual({ x: 0, y: 0, width: 1080, height: 1350 });
  });

  it("nome do arquivo baixado", () => {
    expect(instagramPhotoName(12, 0)).toBe("cod-12-foto-01.jpg");
    expect(instagramPhotoName(7, 9)).toBe("cod-7-foto-10.jpg");
  });
});
