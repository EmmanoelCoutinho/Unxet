import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "react-toastify";
import { getAppUrl } from "../../../lib/appUrl";
import type { ImplementationCredentials } from "../lib/implementation";

// Acesso da conta de implantação. A senha só existe aqui, uma única vez.
export const ImplementationCredentialsBox = ({
  email,
  password,
}: ImplementationCredentials) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        `Acesso: ${getAppUrl()}\nE-mail: ${email}\nSenha: ${password}`,
      );
      setCopied(true);
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie.");
    }
  };

  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <p className="font-medium">Acesso da conta de implantação</p>
      <dl className="mt-2 space-y-1">
        <div className="flex flex-wrap gap-x-2">
          <dt>E-mail:</dt>
          <dd className="break-all font-mono">{email}</dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt>Senha:</dt>
          <dd className="break-all font-mono">{password}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs">
        Guarde agora: a senha não aparece de novo. Se perder, gere outra em
        Assinantes.
      </p>
      <button
        type="button"
        onClick={copy}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-medium hover:bg-amber-100"
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copiado" : "Copiar acesso"}
      </button>
    </div>
  );
};
