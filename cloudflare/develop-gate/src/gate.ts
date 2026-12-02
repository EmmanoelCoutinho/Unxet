// Trava do develop no Cloudflare Pages: só entrega o site com usuário e senha.
// Entra no build só pelo `npm run build:develop`; a produção não tem este código.
// Guia: docs/front-cloudflare.md

export interface Env {
  GATE_USER?: string;
  GATE_PASSWORD?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
}

// O navegador busca estes sem enviar o login; sem eles o PWA não instala.
const isPublicFile = (pathname: string) =>
  pathname === "/manifest.webmanifest" || pathname.startsWith("/icons/");

function blank(status: number, headers: Record<string, string> = {}) {
  return new Response(null, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...headers,
    },
  });
}

async function digest(value: string) {
  const data = new TextEncoder().encode(value);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

// Compara os hashes inteiros: o tempo não revela quanto da senha está certo.
async function safeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

function decodeBasic(authorization: string) {
  const encoded = /^Basic (.+)$/i.exec(authorization)?.[1];
  if (!encoded) return null;
  try {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.GATE_USER || !env.GATE_PASSWORD) return blank(503);

    const { pathname } = new URL(request.url);
    if (isPublicFile(pathname)) {
      const file = await env.ASSETS.fetch(request);
      // Arquivo inexistente volta como o index.html do app: esse não passa.
      const isHtml = file.headers.get("Content-Type")?.includes("text/html");
      if (!isHtml && file.status < 400 && file.status !== 308) return file;
    }

    const authorization = request.headers.get("Authorization");
    if (!authorization) {
      return blank(401, {
        "WWW-Authenticate": 'Basic realm="Acesso restrito", charset="UTF-8"',
      });
    }

    const credentials = decodeBasic(authorization);
    const expected = `${env.GATE_USER}:${env.GATE_PASSWORD}`;
    // Errou: página em branco, sem o navegador pedir de novo.
    if (credentials === null || !(await safeEqual(credentials, expected))) {
      return blank(401);
    }

    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow");
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
