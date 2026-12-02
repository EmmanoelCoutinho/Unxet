# Front no Cloudflare Pages

O front sai da Vercel para o Cloudflare Pages. O DNS continua na GoDaddy: o
Pages aceita subdomínio apontado por CNAME de fora. A landing (`unxet.com.br` e
`www`) e o redirecionamento de `www.app` ficam na Vercel.

| Projeto no Pages | Branch de produção | Domínio |
|---|---|---|
| `unxet-app` | `main` | app.unxet.com.br |
| `unxet-app-develop` | `develop` | develop.unxet.com.br |

São dois projetos porque, com o DNS fora da Cloudflare, um domínio ligado a uma
branch secundária abre a branch de produção.

## No código

- `public/_headers`: cabeçalhos. Enquanto existir o `vercel.json`, mude os dois.
- Não crie `404.html`: sem ele, o Pages devolve o `index.html` em todas as rotas.

## Criar os projetos (uma vez só)

Workers & Pages → Create → Pages → conectar o GitHub.

- Build do `unxet-app`: `npm ci --ignore-scripts && npm run build`. Saída: `dist`.
- Build do `unxet-app-develop`: `npm ci --ignore-scripts && npm run build:develop`
  (inclui a trava de acesso, abaixo). Saída: `dist`.
- `NODE_VERSION=22` e `SKIP_DEPENDENCY_INSTALL=1`: o repositório tem `yarn.lock`
  e `package-lock.json`, e a Cloudflare não deve instalar por conta própria.
- **Previews desligados no `unxet-app`**, para nenhum usar o banco da produção.
- Variáveis copiadas da Vercel, antes do build: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_CLIENT_KEY`, `VITE_APP_URL`, `VITE_VAPID_PUBLIC_KEY`,
  `VITE_META_APP_ID`, `VITE_META_APP_WABA_ID`, `VITE_META_FB_CONFIG_ID`,
  `VITE_META_WA_CONFIG_ID`, `VITE_META_REDIRECT_URI` e, se existir,
  `VITE_TUTORIALS_URL`.
- No `unxet-app-develop`, preencha também as variáveis de Preview, sempre com
  os valores do develop.

Depois de mudar uma variável é preciso publicar de novo: ela entra no build.

## Trava de acesso do develop

O develop pede usuário e senha antes de entregar qualquer página
(`cloudflare/develop-gate`). Errou, a página fica em branco.

- No `unxet-app-develop` → Settings → Variables and Secrets, crie `GATE_USER` e
  `GATE_PASSWORD` como **Secret**, em Production e em Preview, e publique de novo.
  Nunca com `VITE_`: iriam para o código público.
- Sem as duas, o site não abre (503).
- Não há limite de tentativas: use senha longa e aleatória.
- **Nunca** use `build:develop` no `unxet-app`.
- Cada arquivo do develop conta como requisição de Worker, na mesma cota da fila
  de entrada. Em Settings → Runtime, deixe **Fail closed**.

## Virar um domínio

Comece pelo develop, observe 2 ou 3 dias e faça a produção fora do horário de
atendimento.

1. Teste o endereço `.pages.dev`: login, recarregar uma tela interna, tempo
   real, arquivo e áudio. Libere-o antes, temporariamente, nos Redirect URLs do
   Supabase develop.
2. Na GoDaddy, anote o CNAME atual, baixe o TTL e espere o antigo vencer.
3. No Pages → Custom domains, adicione o domínio. Antes do DNS, senão dá 522.
4. Na GoDaddy, troque o CNAME para o endereço `.pages.dev` do projeto.
5. Com o domínio "Active", teste login, push, PWA, convite por e-mail, conexão
   da Meta e o monitor do Better Stack. Pode haver alguns minutos de erro
   enquanto o certificado é emitido.

**Para voltar**: restaure o CNAME antigo na GoDaddy.

## Depois

Com 1 ou 2 semanas sem problema: desconecte o projeto do app na Vercel (não o
da landing), mantendo o redirecionamento de `www.app`, e apague o `vercel.json`.
