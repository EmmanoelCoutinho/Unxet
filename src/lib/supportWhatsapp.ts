// Botão "Fale conosco" do topo: abre uma conversa com o WhatsApp da Unxet.
// O número vem de VITE_UNXET_WHATSAPP (só dígitos, com DDI e DDD, ex.: 5511987654321).
// Sem número configurado o botão não aparece.

export const UNXET_WHATSAPP = (import.meta.env.VITE_UNXET_WHATSAPP ?? "").replace(
  /\D/g,
  "",
);

export function buildSupportWhatsappUrl(
  phone: string,
  companyName?: string | null,
): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) return null;
  const company = companyName?.trim();
  const text = company
    ? `Olá! Sou da empresa ${company} e preciso de ajuda com a Unxet.`
    : "Olá! Preciso de ajuda com a Unxet.";
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
