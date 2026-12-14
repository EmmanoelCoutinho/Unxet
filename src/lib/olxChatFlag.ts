import { IS_PRODUCTION } from "./environment";

// Chat da OLX no card da OLX em Integrações (situação do chat, aviso para
// reconectar e setor das conversas). Anda junto com o secret
// OLX_CHAT_ENABLED das functions, que pede o escopo "chat" no login e
// cadastra na OLX a URL de recebimento.
// Fica escondido na produção até o teste com uma conta real da OLX no
// develop. Ao lançar: trocar por `true` e ligar OLX_CHAT_ENABLED na produção.
export const OLX_CHAT_ENABLED = !IS_PRODUCTION;
