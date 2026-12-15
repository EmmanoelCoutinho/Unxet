import { describe, expect, it } from "vitest";
import { bumpSummary, olxDate, parseOlxBalance, parseOlxBumps } from "./olxInfo.ts";

describe("olxDate", () => {
  it("lê as datas da OLX sem fuso como UTC", () => {
    expect(olxDate("2022-06-30T16:36:32.069324")).toBe("2022-06-30T16:36:32.069Z");
    expect(olxDate("2022-09-01 00:00:00.00000")).toBe("2022-09-01T00:00:00.000Z");
    expect(olxDate("2022-09-01T10:00:00-03:00")).toBe("2022-09-01T13:00:00.000Z");
  });

  it("recusa o que não é data", () => {
    expect(olxDate("ontem")).toBeNull();
    expect(olxDate("2022-13-45 00:00:00")).toBeNull();
    expect(olxDate(123)).toBeNull();
  });
});

describe("parseOlxBalance", () => {
  const full = {
    id: "cc07f89f5f9b691a4bc24d98614e54df",
    name: "Plano Profissional - Imóveis 20",
    ads: { performed: 5, available: 15, total: 20 },
    bumps: {
      plan: { performed: 2, available: 3, total: 5 },
      additional: { performed: 0, available: 1, total: 1 },
    },
    last_renew_date: "2022-06-30T16:36:32.069324",
    next_renew_date: "2022-07-29T16:36:32.069324",
  };

  it("lê o plano, os anúncios, os destaques e as datas", () => {
    expect(parseOlxBalance(full)).toEqual({
      planName: "Plano Profissional - Imóveis 20",
      ads: { performed: 5, available: 15, total: 20 },
      bumpsPlan: { performed: 2, available: 3, total: 5 },
      bumpsAdditional: { performed: 0, available: 1, total: 1 },
      lastRenewAt: "2022-06-30T16:36:32.069Z",
      nextRenewAt: "2022-07-29T16:36:32.069Z",
    });
  });

  it("plano sem destaques", () => {
    const parsed = parseOlxBalance({ ...full, bumps: undefined });
    expect(parsed?.ads?.available).toBe(15);
    expect(parsed?.bumpsPlan).toBeNull();
    expect(parsed?.bumpsAdditional).toBeNull();
  });

  it("descarta números estranhos e respostas sem saldo", () => {
    expect(parseOlxBalance({ ...full, ads: { performed: -1, available: 1, total: 2 }, bumps: {} })).toBeNull();
    expect(parseOlxBalance({ reason: "PRODUCT_NOT_FOUND_BY_ACCOUNT" })).toBeNull();
    expect(parseOlxBalance([])).toBeNull();
    expect(parseOlxBalance(null)).toBeNull();
  });
});

describe("parseOlxBumps", () => {
  it("lê os dois formatos e ignora anúncio sem destaque", () => {
    const parsed = parseOlxBumps([
      { id: "456789", lastBumps: ["2022-09-03 00:00:00.00000", "2022-09-01 00:00:00.00000"] },
      { id: "123456", last_bumps: ["2022-09-04 00:00:00"], next_bumps: ["2022-09-08 00:00:00"] },
      { id: "999999", reason: "NOT_FOUND", message: "Ad not found." },
      { id: "111111", reason: "UNPROCESSABLE_AD" },
      { id: "abc", lastBumps: ["2022-09-04 00:00:00"] },
    ]);
    expect([...parsed.keys()]).toEqual(["456789", "123456"]);
    expect(parsed.get("456789")).toEqual({
      last: ["2022-09-01T00:00:00.000Z", "2022-09-03T00:00:00.000Z"],
      next: [],
    });
    expect(parsed.get("123456")?.next).toEqual(["2022-09-08T00:00:00.000Z"]);
  });

  it("aceita nextBump como texto e resposta que não é lista", () => {
    expect(parseOlxBumps([{ id: 1, nextBump: "2022-09-08 00:00:00" }]).get("1")?.next).toHaveLength(1);
    expect(parseOlxBumps({ reason: "ACCESS_DENIED" }).size).toBe(0);
  });
});

describe("bumpSummary", () => {
  const now = Date.parse("2022-09-06T12:00:00Z");

  it("último aplicado e próximo agendado", () => {
    expect(
      bumpSummary(
        { last: ["2022-09-04T00:00:00.000Z"], next: ["2022-09-05T00:00:00.000Z", "2022-09-08T00:00:00.000Z"] },
        now,
      ),
    ).toEqual({ lastAt: "2022-09-05T00:00:00.000Z", nextAt: "2022-09-08T00:00:00.000Z" });
  });

  it("sem destaque", () => {
    expect(bumpSummary(undefined, now)).toEqual({ lastAt: null, nextAt: null });
  });
});
