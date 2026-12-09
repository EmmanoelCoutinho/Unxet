import { describe, expect, it } from "vitest";
import {
  COMPANY_LOGO_MAX_SOURCE_BYTES,
  companyLogoPath,
  companyLogoSourceError,
  companyLogoUrl,
  fitWithin,
} from "./companyLogo";

const CLINIC = "11111111-2222-3333-4444-555555555555";
// Mesmo formato da constraint clinics_logo_path_format
const DB_PATTERN = /^[0-9a-f-]{36}\/logo-[0-9]{1,16}\.(png|jpg|webp)$/;

describe("companyLogo", () => {
  it("aceita PNG, JPG e WebP e recusa SVG, GIF e arquivo grande", () => {
    expect(companyLogoSourceError({ type: "image/png", size: 1000 })).toBeNull();
    expect(companyLogoSourceError({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(companyLogoSourceError({ type: "image/webp", size: 1000 })).toBeNull();
    expect(companyLogoSourceError({ type: "image/svg+xml", size: 1000 })).toMatch(/PNG, JPG ou WebP/);
    expect(companyLogoSourceError({ type: "image/gif", size: 1000 })).toMatch(/PNG, JPG ou WebP/);
    expect(
      companyLogoSourceError({ type: "image/png", size: COMPANY_LOGO_MAX_SOURCE_BYTES + 1 }),
    ).toMatch(/10 MB/);
  });

  it("monta o caminho na pasta da empresa, no formato que o banco aceita", () => {
    expect(companyLogoPath(CLINIC, "image/png", 1765200000000)).toBe(
      `${CLINIC}/logo-1765200000000.png`,
    );
    expect(companyLogoPath(CLINIC, "image/webp", 1)).toBe(`${CLINIC}/logo-1.webp`);
    expect(companyLogoPath(CLINIC, "image/jpeg")).toMatch(DB_PATTERN);
  });

  it("reduz para no máximo 512 px sem aumentar imagem pequena", () => {
    expect(fitWithin(2048, 1024)).toEqual({ width: 512, height: 256 });
    expect(fitWithin(300, 1200)).toEqual({ width: 128, height: 512 });
    expect(fitWithin(200, 100)).toEqual({ width: 200, height: 100 });
    expect(fitWithin(0, 0)).toEqual({ width: 1, height: 1 });
  });

  it("gera o link público do bucket company-logos", () => {
    expect(companyLogoUrl(null)).toBeNull();
    expect(companyLogoUrl("")).toBeNull();
    expect(companyLogoUrl(`${CLINIC}/logo-1.png`)).toMatch(
      new RegExp(`/storage/v1/object/public/company-logos/${CLINIC}/logo-1\\.png$`),
    );
  });
});
