import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";
import { adminSupabase } from "../lib/adminSupabaseClient";

/**
 * Segunda etapa do login do painel (app autenticador, migration 20261217000000):
 * - verify: a pessoa já tem o app cadastrado, só digita o código;
 * - enroll: primeira vez, mostra o QR Code para cadastrar e confirma com o código.
 */
export type AdminMfaStep =
  | { kind: "verify"; factorId: string }
  | { kind: "enroll"; factorId: string; qrCode: string; secret: string };

type AuthError = { code?: string; message?: string } | null;

type AdminAuthContextType = {
  adminUser: User | null;
  loading: boolean; // bootstrap da sessão
  mfa: AdminMfaStep | null;
  signIn: (email: string, password: string) => Promise<{ error: AuthError }>;
  verifyMfa: (code: string) => Promise<{ error: AuthError }>;
  signOut: () => Promise<void>;
};

export const NOT_PLATFORM_ADMIN = "not_platform_admin";
const FACTOR_NAME = "Painel Unxet";

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(
  undefined,
);

// A regra de verdade está no servidor (RLS + edge functions); aqui só decidimos
// se mostramos o painel.
const isPlatformAdmin = async (userId: string) => {
  const { data, error } = await adminSupabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
};

/** Sessão já passou pelo código? Senão, devolve a etapa que falta. */
const nextMfaStep = async (): Promise<AdminMfaStep | null> => {
  const { data: level, error: levelErr } =
    await adminSupabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (levelErr) throw levelErr;
  if (level?.currentLevel === "aal2") return null;

  const { data: factors, error: listErr } = await adminSupabase.auth.mfa.listFactors();
  if (listErr) throw listErr;

  const verified = factors?.totp?.[0];
  if (verified) return { kind: "verify", factorId: verified.id };

  // Cadastro que ficou pela metade (fechou a aba antes do código): começa de novo
  for (const factor of factors?.all ?? []) {
    if (factor.status === "unverified") {
      await adminSupabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }

  const { data: enrolled, error: enrollErr } = await adminSupabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: FACTOR_NAME,
    issuer: "Unxet",
  });
  if (enrollErr) throw enrollErr;
  return {
    kind: "enroll",
    factorId: enrolled.id,
    qrCode: enrolled.totp.qr_code,
    secret: enrolled.totp.secret,
  };
};

export function AdminAuthProvider({ children }: { children: ReactNode }) {
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [mfa, setMfa] = useState<AdminMfaStep | null>(null);
  const [loading, setLoading] = useState(true);

  // Depois de confirmar que é da equipe: libera o painel ou pede o código
  const continueAfterPassword = useCallback(async (user: User) => {
    const step = await nextMfaStep();
    if (step) {
      setMfa(step);
    } else {
      setMfa(null);
      setAdminUser(user);
    }
  }, []);

  useEffect(() => {
    let active = true;

    const init = async () => {
      try {
        const { data } = await adminSupabase.auth.getSession();
        const sessionUser = data.session?.user ?? null;
        if (!sessionUser) return;

        if (await isPlatformAdmin(sessionUser.id)) {
          if (active) await continueAfterPassword(sessionUser);
        } else {
          await adminSupabase.auth.signOut({ scope: "local" });
        }
      } catch (e) {
        console.error("Erro ao inicializar sessão do painel:", e);
        await adminSupabase.auth.signOut({ scope: "local" });
      } finally {
        if (active) setLoading(false);
      }
    };

    init();

    const { data: listener } = adminSupabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        setAdminUser(null);
        setMfa(null);
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [continueAfterPassword]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const { data, error } = await adminSupabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) return { error };

      try {
        if (data.user && (await isPlatformAdmin(data.user.id))) {
          await continueAfterPassword(data.user);
          return { error: null };
        }
      } catch (e: any) {
        await adminSupabase.auth.signOut({ scope: "local" });
        return { error: { code: e?.code, message: e?.message } };
      }

      // Conta válida, mas não é da equipe da Unxet
      await adminSupabase.auth.signOut({ scope: "local" });
      return { error: { code: NOT_PLATFORM_ADMIN } };
    },
    [continueAfterPassword],
  );

  const verifyMfa = useCallback(
    async (code: string) => {
      if (!mfa) return { error: { message: "Faça login novamente." } };
      const { error } = await adminSupabase.auth.mfa.challengeAndVerify({
        factorId: mfa.factorId,
        code: code.replace(/\D/g, ""),
      });
      if (error) return { error };

      const { data } = await adminSupabase.auth.getUser();
      setMfa(null);
      setAdminUser(data.user ?? null);
      return { error: null };
    },
    [mfa],
  );

  const signOut = useCallback(async () => {
    await adminSupabase.auth.signOut({ scope: "local" });
    setAdminUser(null);
    setMfa(null);
  }, []);

  const value = useMemo(
    () => ({ adminUser, loading, mfa, signIn, verifyMfa, signOut }),
    [adminUser, loading, mfa, signIn, verifyMfa, signOut],
  );

  return (
    <AdminAuthContext.Provider value={value}>
      {children}
    </AdminAuthContext.Provider>
  );
}

export function useAdminAuth() {
  const ctx = useContext(AdminAuthContext);
  if (!ctx) {
    throw new Error("useAdminAuth must be used inside <AdminAuthProvider />");
  }
  return ctx;
}
