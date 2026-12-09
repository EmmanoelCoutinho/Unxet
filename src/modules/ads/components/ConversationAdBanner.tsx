import React from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon, TargetIcon } from "lucide-react";
import { fetchConversationAdReferral } from "../api";
import { adChannelLabel, adLabel, adLink } from "../utils";

type Props = {
  conversationId: string;
  compact?: boolean;
};

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" });

/** Faixa "Veio do anúncio X" no topo da conversa. */
export const ConversationAdBanner: React.FC<Props> = ({ conversationId, compact }) => {
  const { data: ad } = useQuery({
    queryKey: ["ad-referral", "conversation", conversationId],
    queryFn: () => fetchConversationAdReferral(conversationId),
    staleTime: 60_000,
  });

  if (!ad) return null;
  const link = adLink(ad.sourceUrl);

  return (
    <div className="flex items-center gap-2 border-b border-sky-100 bg-sky-50 px-3 py-2 text-xs text-sky-900">
      <TargetIcon className="h-3.5 w-3.5 flex-shrink-0 text-sky-600" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        Veio do anúncio <strong className="font-semibold">{adLabel(ad)}</strong>
        {!compact && (
          <>
            {" "}
            · {adChannelLabel(ad.channel)} em {shortDate(ad.createdAt)}
          </>
        )}
      </span>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex flex-shrink-0 items-center gap-1 font-medium text-sky-700 hover:underline"
        >
          Ver anúncio
          <ExternalLinkIcon className="h-3 w-3" />
        </a>
      )}
    </div>
  );
};
