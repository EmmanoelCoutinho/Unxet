// Palavras comuns no atendimento por WhatsApp que o dicionário pt-BR não
// conhece: abreviações, marcas e estrangeirismos. Sempre em minúsculas.
const ALLOWED = new Set([
  // abreviações de conversa
  "vc", "vcs", "voces", "tb", "tbm", "tmb", "pq", "pra", "pro", "pros", "pras",
  "q", "qd", "qdo", "qnd", "qto", "qts", "blz", "obg", "obgd", "obgda", "vlw",
  "valeu", "td", "tds", "hj", "amn", "msg", "msgs", "mt", "mto", "mta", "mtos",
  "mtas", "cmg", "ctg", "dps", "agr", "aq", "ai", "ae", "aki", "eh", "ta", "tá",
  "to", "tô", "né", "nd", "ngm", "flw", "abs", "bjs", "bj", "pfv", "pfvr", "pf",
  "sdds", "kk", "kkk", "kkkk", "kkkkk", "rs", "rsrs", "rsrsrs", "haha", "hahaha",
  "hehe", "ok", "okay", "oi", "oie", "olá", "tchau", "opa", "eita", "uai", "beleza",
  "zap", "whats", "wpp", "insta", "face", "add", "dm", "pv", "aff", "affs",
  "hrs", "min", "seg", "seg.", "qua", "qui", "sex", "sáb", "dom", "ter",
  // pagamento e documentos
  "pix", "boleto", "boletos", "cpf", "cnpj", "cep", "rg", "cnh", "nf", "nfe",
  "nfs", "ted", "doc", "qrcode", "copia", "cartão",
  // tecnologia e marcas
  "whatsapp", "instagram", "facebook", "google", "maps", "gmail", "youtube",
  "tiktok", "app", "apps", "site", "sites", "link", "links", "online", "offline",
  "email", "emails", "e-mail", "e-mails", "login", "logins", "senha", "wifi",
  "wi-fi", "internet", "delivery", "ifood", "uber", "unxet", "drive",
  "feedback", "feedbacks", "status", "check-in", "checkin", "check-out",
  "checkout", "follow-up", "free", "show", "top", "print", "prints", "story",
  "stories", "post", "posts", "reels", "live", "lives", "chat", "chats", "bot",
  "bots", "card", "cards", "kit", "kits", "combo", "combos", "promo", "promos",
  "cashback", "voucher", "vouchers", "frete", "fretes", "sedex", "correios",
  "motoboy", "motoboys", "home", "office", "coworking", "marketing", "design",
  "layout", "layouts", "notebook", "smartphone", "iphone", "android", "pdf",
  "pdfs", "jpg", "png", "mp3", "mp4", "zip", "ia",
]);

/** Palavra aceita sem consultar o dicionário (comparação sem maiúsculas). */
export function isAllowedWord(word: string): boolean {
  return ALLOWED.has(word.toLocaleLowerCase("pt-BR"));
}
