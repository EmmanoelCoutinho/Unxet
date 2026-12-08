import React, { useEffect, useState } from "react";
import { Building2Icon } from "lucide-react";
import { companyLogoUrl } from "../../lib/companyLogo";

type CompanyLogoProps = {
  logoPath?: string | null;
  name?: string | null;
  /** Classes de tamanho (ex.: "h-7 w-7"). */
  className?: string;
};

/** Logo da empresa; sem logo (ou se o link falhar), o ícone de prédio. */
export const CompanyLogo: React.FC<CompanyLogoProps> = ({
  logoPath,
  name,
  className = "h-7 w-7",
}) => {
  const url = companyLogoUrl(logoPath);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={name ? `Logo de ${name}` : "Logo da empresa"}
        className={`${className} flex-shrink-0 rounded-md object-contain`}
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${className} flex flex-shrink-0 items-center justify-center rounded-md bg-blue-50 text-[#0A84FF]`}
    >
      <Building2Icon className="h-4 w-4" />
    </span>
  );
};

type CompanyBadgeProps = {
  name: string;
  logoPath?: string | null;
  className?: string;
};

/**
 * Empresa no topo do app: logo e nome, sem borda nem fundo (é informação,
 * não botão).
 */
export const CompanyBadge: React.FC<CompanyBadgeProps> = ({ name, logoPath, className = "" }) => (
  <div className={`flex min-w-0 items-center gap-2.5 ${className}`} title={name}>
    <CompanyLogo logoPath={logoPath} name={name} />
    <span className="truncate text-sm font-semibold text-gray-800">{name}</span>
  </div>
);
