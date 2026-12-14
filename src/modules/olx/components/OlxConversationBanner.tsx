import React from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ExternalLinkIcon } from "lucide-react";
import { fetchOlxConversationAd } from "../api/olx";
import { OlxChannelIcon } from "./OlxChannelIcon";

type Props = {
  conversationId: string;
  compact?: boolean;
};

/**
 * Faixa "Chat do anúncio X na OLX" no topo da conversa: o imóvel do Catálogo
 * quando o anúncio foi publicado pela Unxet, senão o número do anúncio.
 */
export const OlxConversationBanner: React.FC<Props> = ({ conversationId, compact }) => {
  const { data: ad } = useQuery({
    queryKey: ["olx-conversation-ad", conversationId],
    queryFn: () => fetchOlxConversationAd(conversationId),
    staleTime: 60_000,
  });

  if (!ad || (!ad.product && !ad.list_id)) return null;

  return (
    <div className="flex items-center gap-2 border-b border-purple-100 bg-purple-50 px-3 py-2 text-xs text-purple-900">
      <OlxChannelIcon className="h-3.5 w-3.5 flex-shrink-0 text-purple-600" />
      <span className="min-w-0 flex-1 truncate">
        {ad.product ? (
          <>
            Chat do anúncio <strong className="font-semibold">{ad.product.name}</strong>
            {!compact && " na OLX"}
          </>
        ) : (
          <>
            Chat do anúncio <strong className="font-semibold">{ad.list_id}</strong> na OLX
          </>
        )}
      </span>
      {ad.product && !compact && (
        <Link to="/inbox/catalog" className="flex-shrink-0 font-medium text-purple-700 hover:underline">
          Catálogo
        </Link>
      )}
      {ad.ad_url && (
        <a
          href={ad.ad_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex flex-shrink-0 items-center gap-1 font-medium text-purple-700 hover:underline"
        >
          Ver anúncio
          <ExternalLinkIcon className="h-3 w-3" />
        </a>
      )}
    </div>
  );
};
