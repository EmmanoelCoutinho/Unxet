// Botão "Fale conosco" do topo: abre uma conversa com o WhatsApp da Unxet.
// Número padrão: +55 (91) 98046-6347. VITE_UNXET_WHATSAPP (só dígitos, com DDI
// e DDD) troca o número sem mexer no código.

const DEFAULT_UNXET_WHATSAPP = "5591980466347";

export const UNXET_WHATSAPP = (
  import.meta.env.VITE_UNXET_WHATSAPP || DEFAULT_UNXET_WHATSAPP
).replace(/\D/g, "");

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
