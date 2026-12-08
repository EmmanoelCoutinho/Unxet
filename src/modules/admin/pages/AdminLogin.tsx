import React, { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { toast } from "react-toastify";
import { ShieldCheck } from "lucide-react";
import { Card } from "../../../components/ui/Card";
import { Input } from "../../../components/ui/Input";
import { Button } from "../../../components/ui/Button";
import logo from "../../../assets/logo-unxet.png";
import { translateAuthError } from "../../../lib/authErrors";
import { NOT_PLATFORM_ADMIN, useAdminAuth } from "../contexts/AdminAuthContext";

const MfaForm: React.FC = () => {
  const { mfa, verifyMfa, signOut } = useAdminAuth();
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  if (!mfa) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const { error } = await verifyMfa(code);
    setSubmitting(false);
    if (error) {
      setCode("");
      toast.error(translateAuthError(error, "Código inválido. Tente de novo."));
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl bg-slate-50 p-3 text-sm text-gray-600">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#003366] dark:text-sky-300" />
        {mfa.kind === "enroll" ? (
          <p>
            O painel exige verificação em duas etapas. Abra um app autenticador
            (Google Authenticator, Microsoft Authenticator, 1Password…), leia o
            QR Code e digite o código de 6 dígitos que aparecer.
          </p>
        ) : (
          <p>Digite o código de 6 dígitos do seu app autenticador.</p>
        )}
      </div>

      {mfa.kind === "enroll" && (
        <div className="space-y-2 text-center">
          <img
            src={mfa.qrCode}
            alt="QR Code para cadastrar o app autenticador"
            className="mx-auto h-48 w-48 rounded-lg bg-white p-2"
          />
          <p className="text-xs text-gray-500">
            Sem câmera? Digite esta chave no app:
            <span className="mt-1 block select-all break-all font-mono text-gray-900">
              {mfa.secret}
            </span>
          </p>
        </div>
      )}

      <Input
        label="Código"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="000000"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        autoFocus
        required
      />
      <Button
        type="submit"
        variant="secondary"
        className="w-full"
        isLoading={submitting}
        disabled={code.length !== 6}
      >
        {mfa.kind === "enroll" ? "Ativar e entrar" : "Confirmar"}
      </Button>
      <button
        type="button"
        onClick={signOut}
        className="block w-full text-center text-sm text-gray-500 hover:text-gray-900"
      >
        Voltar
      </button>
    </form>
  );
};

export const AdminLogin: React.FC = () => {
  const { adminUser, mfa, signIn } = useAdminAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (adminUser) return <Navigate to="/admin/overview" replace />;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const { error } = await signIn(email.trim(), password);
    setSubmitting(false);
    if (!error) return;

    toast.error(
      error.code === NOT_PLATFORM_ADMIN
        ? "Esta conta não tem acesso ao painel administrativo."
        : "Erro ao entrar: " +
            translateAuthError(error, "Não foi possível entrar. Tente novamente."),
    );
  }

  return (
    <div className="min-h-screen w-full bg-slate-50 flex items-center justify-center p-4">
      <Card className="w-full max-w-md p-5 sm:p-8">
        <div className="text-center mb-8">
          <img
            src={logo}
            alt="Unxet"
            className="mx-auto w-56 mb-2 object-contain"
          />
          <p className="text-gray-900 text-lg">Painel administrativo</p>
          <p className="mt-1 text-sm text-gray-500">
            Acesso restrito à equipe da Unxet
          </p>
        </div>

        {mfa ? (
          <MfaForm />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="E-mail"
              type="email"
              placeholder="seu@email.com"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              label="Senha"
              type="password"
              placeholder="••••••••"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <Button
              type="submit"
              variant="secondary"
              className="w-full"
              isLoading={submitting}
            >
              Entrar
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
};
