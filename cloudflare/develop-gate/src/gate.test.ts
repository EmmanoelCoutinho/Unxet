import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "./gate";

const PASSWORD = "sénha:com-dois-pontos";
const assets = vi.fn<(request: Request) => Promise<Response>>();
const env: Env = { GATE_USER: "time", GATE_PASSWORD: PASSWORD, ASSETS: { fetch: assets } };

const basic = (user: string, password: string) =>
  "Basic " + Buffer.from(`${user}:${password}`, "utf8").toString("base64");

function call(path: string, authorization?: string, custom: Env = env) {
  const headers = new Headers(authorization ? { Authorization: authorization } : {});
  return worker.fetch(new Request(`https://develop.example${path}`, { headers }), custom);
}

describe("trava do develop", () => {
  beforeEach(() => {
    assets.mockReset();
    assets.mockImplementation(async () =>
      new Response("app", { headers: { "Content-Type": "text/html" } }),
    );
  });

  it.each(["/", "/inbox", "/assets/index.js", "/assets/nao-existe", "/sw.js", "/_headers"])(
    "sem login, pede usuário e senha em %s e não entrega nada",
    async (path) => {
      const response = await call(path);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toContain("Basic");
      expect(await response.text()).toBe("");
      expect(assets).not.toHaveBeenCalled();
    },
  );

  it("com login certo, entrega o site e mantém fora dos buscadores", async () => {
    const response = await call("/inbox", basic("time", PASSWORD));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("app");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it.each([
    ["senha errada", basic("time", "x")],
    ["usuário errado", basic("outro", PASSWORD)],
    ["vazio", basic("", "")],
    ["sem dois pontos", "Basic " + Buffer.from("time").toString("base64")],
    ["base64 inválido", "Basic %%%"],
    ["outro esquema", "Bearer abc"],
  ])("%s: página em branco, sem pedir de novo", async (_name, authorization) => {
    const response = await call("/", authorization);
    expect(response.status).toBe(401);
    expect(response.headers.has("WWW-Authenticate")).toBe(false);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.text()).toBe("");
    expect(assets).not.toHaveBeenCalled();
  });

  it.each([
    { ...env, GATE_USER: undefined },
    { ...env, GATE_PASSWORD: undefined },
    { ...env, GATE_USER: "", GATE_PASSWORD: "" },
  ])("sem as variáveis, fica fechado", async (custom) => {
    const response = await call("/", basic("", ""), custom);
    expect(response.status).toBe(503);
    expect(assets).not.toHaveBeenCalled();
  });

  it("libera manifest e ícones, que o navegador busca sem login", async () => {
    assets.mockImplementation(async () =>
      new Response("x", { headers: { "Content-Type": "image/png" } }),
    );
    expect((await call("/manifest.webmanifest")).status).toBe(200);
    expect((await call("/icons/icon-192.png")).status).toBe(200);
  });

  it("não vaza o app por um ícone que não existe", async () => {
    const response = await call("/icons/nao-existe");
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
  });
});
