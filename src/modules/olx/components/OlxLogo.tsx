import React from "react";

/**
 * Marca da OLX (O roxo, L verde, X laranja) para identificar a integração
 * em Integrações e no Catálogo.
 */
export const OlxLogo: React.FC<{ className?: string; title?: string }> = ({ className = "h-5 w-auto", title = "OLX" }) => (
  <svg viewBox="0 0 64 28" className={className} role="img" aria-label={title}>
    <title>{title}</title>
    <g fontFamily="Arial Black, Arial, Helvetica, sans-serif" fontWeight="900" fontSize="26">
      <text x="0" y="23" fill="#6E0AD6">O</text>
      <text x="22" y="23" fill="#8CE563">L</text>
      <text x="40" y="23" fill="#F28000">X</text>
    </g>
  </svg>
);
