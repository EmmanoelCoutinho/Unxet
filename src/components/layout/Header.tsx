import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MenuIcon, MessageCircleIcon } from "lucide-react";
import { CompanyBadge } from "./CompanyBadge";
import logo from "../../assets/logo-unxet.png";
import { useAuth } from "../../contexts/AuthContext";
import { useClinic } from "../../contexts/ClinicContext";
import { ProfileModal } from "./ProfileModal";
import { MobileNav } from "./MobileNav";
import { useSidebarNavigation } from "./AppSidebar";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { useInternalUnreadTotal } from "../../modules/internalChat/hooks/useInternalChat";
import { NotificationBell } from "../../modules/notifications/NotificationBell";
import {
  CURRENT_RELEASE,
  formatReleaseDate,
} from "../../modules/changelog/releases";
import { APP_ENVIRONMENT, IS_PRODUCTION } from "../../lib/environment";
import {
  UNXET_WHATSAPP,
  buildSupportWhatsappUrl,
} from "../../lib/supportWhatsapp";

function getInitials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0] || "")
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export const Header = () => {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const { clinic, roleName } = useClinic();

  const initials = useMemo(
    () => getInitials(profile?.name || ""),
    [profile?.name],
  );

  const [open, setOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const internalUnread = useInternalUnreadTotal();
  // Tela nova no menu (etiqueta "Novo"): o celular só vê o botão do menu
  const hasNewMenuItem = useSidebarNavigation().items.some((item) => item.isNew);
  const isAdmin = profile?.role === "admin";
  const supportUrl = useMemo(
    () => buildSupportWhatsappUrl(UNXET_WHATSAPP, clinic?.name),
    [clinic?.name],
  );

  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const handleSingOut = async () => {
    await signOut();
    setOpen(false);
    navigate("/login");
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (!open) return;
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) ||
          buttonRef.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  return (
    <header className="w-full border-b border-gray-200 bg-white fixed top-0 h-16 z-[38]">
      <div className="mx-auto max-w-7xl px-3 sm:px-4 h-full flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="relative -ml-1 rounded-lg p-2 text-gray-700 hover:bg-gray-100 md:hidden"
            aria-label="Abrir menu"
            aria-expanded={mobileNavOpen}
          >
            <MenuIcon className="h-6 w-6" />
            {/* O menu fica fechado no celular: sinaliza mensagem interna não lida */}
            {internalUnread > 0 ? (
              <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-[#0A84FF] ring-2 ring-white" />
            ) : (
              hasNewMenuItem && (
                <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
              )
            )}
          </button>
          <Link to="/inbox" className="flex items-center gap-2 select-none">
            <img src={logo} alt="Unxet logo" className="w-28 sm:w-36" />
          </Link>
          {!IS_PRODUCTION && (
            <span
              className="flex-shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-700"
              title={
                APP_ENVIRONMENT === "local"
                  ? "Banco local de testes"
                  : "Ambiente de testes (develop): sem dados de clientes reais"
              }
            >
              {APP_ENVIRONMENT === "local" ? "Local" : "Testes"}
            </span>
          )}
        </div>
        <div className="relative flex min-w-0 items-center justify-end gap-3">
          {clinic?.name && (
            <>
              <CompanyBadge
                name={clinic.name}
                logoPath={clinic.logo_path}
                className="hidden max-w-[16rem] sm:flex lg:max-w-xs"
              />
              <span aria-hidden="true" className="hidden h-6 w-px flex-shrink-0 bg-gray-200 sm:block" />
            </>
          )}
          {supportUrl && (
            <a
              href={supportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-[#25D366] p-2 text-sm font-semibold text-white transition hover:brightness-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#25D366] focus:ring-offset-2 sm:px-3.5 sm:py-1.5"
              title="Fale com a Unxet pelo WhatsApp"
              aria-label="Fale conosco pelo WhatsApp"
            >
              <MessageCircleIcon className="h-4 w-4" />
              <span className="hidden sm:inline">Fale conosco</span>
            </a>
          )}
          <NotificationBell userId={profile?.user_id} />
          <button
            ref={buttonRef}
            onClick={() => setOpen((v) => !v)}
            className="w-9 h-9 flex-shrink-0 rounded-full bg-[#0A84FF] text-white flex items-center justify-center font-semibold transition hover:brightness-110 active:scale-95 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#0A84FF]"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="Abrir menu do usuário"
          >
            {initials}
          </button>
          {/* Fica sempre montado para animar a abertura e o fechamento */}
          <div
            ref={menuRef}
            role="menu"
            aria-hidden={!open}
            className={`absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] origin-top-right rounded-lg border border-gray-200 bg-white shadow-lg z-50 overflow-hidden transition-[opacity,transform,visibility] duration-150 ease-out motion-reduce:transition-none ${
              open
                ? "visible translate-y-0 scale-100 opacity-100"
                : "invisible pointer-events-none -translate-y-1 scale-95 opacity-0"
            }`}
          >
            <div className="px-4 py-3 bg-gray-50">
              <div className="text-gray-900 font-medium truncate">
                {profile?.name}
              </div>
              {clinic?.name && (
                <div className="truncate text-xs text-gray-500 sm:hidden">
                  {clinic.name}
                </div>
              )}
              {profile?.role && (
                <div className="text-sm text-gray-600">
                  {roleName}
                </div>
              )}
            </div>
            <div className="py-1">
              <button
                className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-100"
                onClick={() => {
                  setOpen(false);
                  setProfileOpen(true);
                }}
              >
                Meu perfil
              </button>
              {isAdmin && (
                <button
                  className="w-full text-left px-4 py-2.5 text-sm hover:bg-gray-100"
                  onClick={() => {
                    setOpen(false);
                    navigate("/inbox/settings");
                  }}
                >
                  Configurações
                </button>
              )}
              <div className="my-1 h-px bg-gray-200" />
              <ThemeSwitcher />
              <div className="my-1 h-px bg-gray-200" />
              <button
                className="w-full text-left px-4 py-2.5 text-sm text-red-600 hover:bg-red-50"
                onClick={handleSingOut}
              >
                Sair
              </button>
            </div>
            <div className="border-t border-gray-200 px-4 py-2 text-[11px] text-gray-400">
              Unxet {CURRENT_RELEASE.version} · atualizada em{" "}
              {formatReleaseDate(CURRENT_RELEASE.date)}
            </div>
          </div>
        </div>
      </div>
      <MobileNav
        open={mobileNavOpen}
        onClose={closeMobileNav}
        clinicName={clinic?.name}
      />
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </header>
  );
};
