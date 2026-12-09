import React from "react";
import { MapPinIcon, RadioIcon } from "lucide-react";
import type { LocationCard } from "../../lib/sharedLocation";

const formatCoordinate = (value: number) =>
  value.toLocaleString("pt-BR", { minimumFractionDigits: 4, maximumFractionDigits: 6 });

/**
 * Cartão da localização compartilhada (recebida ou enviada), no lugar do
 * texto "📍 Localização: nome - endereço" + link. O botão "Abrir no Google
 * Maps" continua embaixo, no MessageBubble.
 *
 * Localização em tempo real: o WhatsApp só entrega ao Unxet o ponto de quando
 * a pessoa começou a compartilhar, e mostrar esse ponto parado engana. O cartão
 * avisa que é para acompanhar no celular (sem ponto e sem o botão do Maps).
 */
export const SharedLocationCard: React.FC<{
  location: LocationCard;
  outgoing: boolean;
}> = ({ location, outgoing }) => {
  if (location.live) {
    return (
      <div className="flex w-64 max-w-full items-start gap-3">
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
            outgoing ? "bg-[#fff]/20 text-white" : "bg-rose-500 text-white"
          }`}
          aria-hidden="true"
        >
          <RadioIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug">Localização em tempo real</p>
          <p className={`mt-0.5 text-xs leading-relaxed ${outgoing ? "text-blue-100" : "text-gray-500"}`}>
            O Unxet não tem suporte a localização em tempo real. Acompanhe pelo
            WhatsApp do celular.
          </p>
        </div>
      </div>
    );
  }

  const title = location.name ?? location.address ?? "Localização";
  const address = location.name ? location.address : undefined;
  const coordinates = `${formatCoordinate(location.latitude)}; ${formatCoordinate(location.longitude)}`;

  return (
    <div className="flex w-64 max-w-full items-start gap-3">
      <span
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
          outgoing ? "bg-[#fff]/20 text-white" : "bg-rose-500 text-white"
        }`}
        aria-hidden="true"
      >
        <MapPinIcon className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 break-words text-sm font-semibold leading-snug">{title}</p>
        {address && (
          <p className={`mt-0.5 line-clamp-2 break-words text-xs ${outgoing ? "text-blue-100" : "text-gray-500"}`}>
            {address}
          </p>
        )}
        <p
          className={`mt-0.5 text-[11px] ${outgoing ? "text-blue-100/80" : "text-gray-400"}`}
          title="Latitude; longitude"
        >
          {coordinates}
        </p>
      </div>
    </div>
  );
};
