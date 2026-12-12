import { IS_PRODUCTION } from "./environment";

// Post do Instagram no Catálogo (botão, janela e "Cód." no card).
// Fica escondido na produção até a Meta aprovar publicação, comentários e
// métricas: só lança quando o Unxet já troca dados com o Instagram.
// No develop e no local aparece para gravar o vídeo do pedido à Meta.
// Ao lançar: trocar por `true` e pôr o item em NEXT_RELEASE.
export const INSTAGRAM_POSTS_ENABLED = !IS_PRODUCTION;
