import React from "react";

/**
 * Selo do canal OLX (lista de conversas, filtro, histórico do cliente). Do
 * tamanho dos ícones do lucide (w-4 h-4) e na cor do texto em volta.
 */
export const OlxChannelIcon: React.FC<{ className?: string }> = ({ className = "h-4 w-4" }) => (
  <svg viewBox="0 0 16 16" className={className} aria-hidden="true" focusable="false">
    <rect x="0.75" y="0.75" width="14.5" height="14.5" rx="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <text
      x="8"
      y="10.6"
      textAnchor="middle"
      fontSize="6.4"
      fontWeight="800"
      fontFamily="system-ui, -apple-system, Segoe UI, sans-serif"
      fill="currentColor"
    >
      OLX
    </text>
  </svg>
);
