import { AI_ASSISTANT_ENABLED } from "./lib/aiAssistantFlag";
import React, { ReactNode, Suspense, lazy } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Login } from "./pages/Login";
import { ForgotPassword } from "./pages/ForgotPassword"; 
import { Inbox } from "./pages/Inbox";
import { Chat } from "./pages/Chat";
import { Header } from "./components/layout/Header";
import { MaintenanceBanner } from "./components/layout/MaintenanceBanner";
import { BillingBanner } from "./components/layout/BillingBanner";
import { AiUsageBanner } from "./components/layout/AiUsageBanner";
import { WhatsappSyncBanner } from "./components/layout/WhatsappSyncBanner";
import { AccessSuspended } from "./pages/AccessSuspended";
import { PushNotificationsBridge } from "./components/PushNotificationsBridge";
import { PresenceHeartbeat } from "./components/PresenceHeartbeat";
import { InternalChatBridge } from "./components/InternalChatBridge";
import { FloatingChatsProvider } from "./modules/floatingChats/FloatingChatsContext";
import { FloatingChatsLayer } from "./modules/floatingChats/FloatingChatsLayer";
import { ConversationsProvider } from "./contexts/ConversationsContext";
import {
  internalDockEdgeWidth,
  useInternalDock,
} from "./modules/internalChat/dock/dockStore";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { ConfirmDialogProvider } from "./components/ui/ConfirmDialog";
import { AuthProvider, useAuth } from "./contexts/AuthContext";
import { InboxEmpty } from "./pages/InboxEmpty";
import { ClinicProvider, useClinic } from "./contexts/ClinicContext";
import { AuthCallback } from "./pages/Callback";
import { SetPassword } from "./pages/SetPassword";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import type { PlanFeature } from "./constants/plans";
import type { Permission } from "./modules/roles/permissions";
import { PlanUpgradeNotice } from "./components/PlanUpgradeNotice";
import { INSTAGRAM_POSTS_ENABLED } from "./lib/instagramFlag";

// Telas fora do atendimento do dia a dia são baixadas só quando abertas
const InboxAnalyticsDashboard = lazy(() =>
  import("./pages/InboxAnalyticsDashboard").then((m) => ({
    default: m.InboxAnalyticsDashboard,
  })),
);
const ReportsPage = lazy(() =>
  import("./pages/ReportsPage").then((m) => ({ default: m.ReportsPage })),
);
const Tags = lazy(() =>
  import("./pages/Tags").then((m) => ({ default: m.Tags })),
);
const DepartmentsPage = lazy(() =>
  import("./pages/DepartmentsPage").then((m) => ({
    default: m.DepartmentsPage,
  })),
);
const AttendantsPage = lazy(() =>
  import("./pages/AttendantsPage").then((m) => ({ default: m.AttendantsPage })),
);
const MetaIntegrationsPage = lazy(() =>
  import("./pages/IntegrationsMetaPage").then((m) => ({
    default: m.MetaIntegrationsPage,
  })),
);
const OlxCallbackPage = lazy(() =>
  import("./pages/OlxCallbackPage").then((m) => ({ default: m.OlxCallbackPage })),
);
const MetaCallbackPage = lazy(() =>
  import("./pages/IntegrationCallbackPage").then((m) => ({
    default: m.MetaCallbackPage,
  })),
);
const ConversationAutomationSettingsPage = lazy(() =>
  import("./pages/ConversationAutomationSettingsPage").then((m) => ({
    default: m.ConversationAutomationSettingsPage,
  })),
);
const CompanyProfilePage = lazy(() =>
  import("./pages/CompanyProfilePage").then((m) => ({
    default: m.CompanyProfilePage,
  })),
);
const BotsSettingsPage = lazy(() =>
  import("./pages/BotsSettingsPage").then((m) => ({
    default: m.BotsSettingsPage,
  })),
);
const AiAssistantPage = lazy(() => import("./pages/AiAssistantPage"));
const BotEditorPage = lazy(() =>
  import("./pages/BotEditorPage").then((m) => ({ default: m.BotEditorPage })),
);
const QuickMessagesPage = lazy(() =>
  import("./pages/QuickMessagesPage").then((m) => ({
    default: m.QuickMessagesPage,
  })),
);
const FileLibraryPage = lazy(() => import("./pages/FileLibraryPage"));
const AgendaPage = lazy(() => import("./pages/AgendaPage"));
const CatalogPage = lazy(() => import("./pages/CatalogPage"));
const InstagramPage = lazy(() => import("./pages/InstagramPage"));
const AgendaSettingsPage = lazy(() => import("./pages/AgendaSettingsPage"));
const BlockedContactsPage = lazy(() => import("./pages/BlockedContactsPage"));
const TutorialsPage = lazy(() => import("./pages/TutorialsPage"));
const ReleaseNotesPage = lazy(() => import("./pages/ReleaseNotesPage"));
const MetaTemplatesPage = lazy(() =>
  import("./pages/MetaTemplates").then((m) => ({
    default: m.MetaTemplatesPage,
  })),
);
const ContactsPage = lazy(() =>
  import("./pages/Contacts").then((m) => ({ default: m.ContactsPage })),
);
const InternalChatPage = lazy(() =>
  import("./pages/InternalChat").then((m) => ({
    default: m.InternalChatPage,
  })),
);

const LeadsKanbanPage = lazy(() =>
  import("./pages/LeadsKanban").then((m) => ({
    default: m.LeadsKanbanPage,
  })),
);

const ScheduledMessagesPage = lazy(() =>
  import("./pages/ScheduledMessages").then((m) => ({
    default: m.ScheduledMessagesPage,
  })),
);
const ScheduledMessageEditorPage = lazy(() =>
  import("./pages/ScheduledMessageEditor").then((m) => ({
    default: m.ScheduledMessageEditorPage,
  })),
);

// Painel da Unxet: login e sessão próprios, fora do app das empresas
const AdminApp = lazy(() =>
  import("./modules/admin/AdminApp").then((m) => ({ default: m.AdminApp })),
);

type RequireAuthProps = {
  children: ReactNode;
};

const AuthLoadingScreen = () => (
  <div className="min-h-dvh w-full flex items-center justify-center bg-white">
    <div className="flex flex-col items-center gap-3 text-gray-600">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
      <span className="text-sm">Carregando sessão...</span>
    </div>
  </div>
);

const RequireAuth = ({ children }: RequireAuthProps) => {
  const { authUser, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <AuthLoadingScreen />;
  }

  if (!authUser) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
};

const PageLoading = () => (
  <div className="flex h-full min-h-[40dvh] w-full items-center justify-center">
    <div className="h-7 w-7 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
  </div>
);

// Telas de gestão: atendente é mandado de volta para os atendimentos
const AdminOnly = ({ children }: { children: ReactNode }) => {
  const { membership, loading } = useClinic();

  if (loading) return <PageLoading />;
  if (membership?.role !== "admin") return <Navigate to="/inbox" replace />;

  return <>{children}</>;
};

// Telas liberadas por cargo: sem a permissão, volta para os atendimentos
const RequirePermission = ({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) => {
  const { can, loading } = useClinic();

  if (loading) return <PageLoading />;
  if (!can(permission)) return <Navigate to="/inbox" replace />;

  return <>{children}</>;
};

// Ao lado da lista de conversas: painel para quem tem acesso, tela neutra para os demais
const InboxHome = () => {
  const { can, loading, hasFeature } = useClinic();

  if (loading) return <PageLoading />;
  return can("dashboard.view") && hasFeature("analytics") ? (
    <InboxAnalyticsDashboard />
  ) : (
    <InboxEmpty />
  );
};

// Recursos fora do plano da empresa: aviso no lugar da tela
const PlanGate = ({
  feature,
  children,
}: {
  feature: PlanFeature;
  children: ReactNode;
}) => {
  const { hasFeature, loading } = useClinic();

  if (loading) return <PageLoading />;
  if (!hasFeature(feature)) return <PlanUpgradeNotice feature={feature} />;

  return <>{children}</>;
};

// "Mensagens programadas" virou "Campanhas": links e notificações antigos
// (/inbox/scheduled-messages/...) continuam abrindo a mesma tela
const LegacyCampaignRedirect = () => {
  const location = useLocation();
  const rest = location.pathname.replace(/^\/inbox\/scheduled-messages/, "");
  return <Navigate to={`/inbox/campaigns${rest}${location.search}`} replace />;
};

function RoutedApp() {
  const location = useLocation();
  
  // Otimizado: Evita exibir o Header em qualquer rota de autenticação/recuperação
  const authRoutes = ["/login", "/forgot-password", "/auth/callback", "/auth/set-password"];
  const showHeader = !authRoutes.includes(location.pathname);
  const { loading } = useAuth();
  const { subscription, loading: clinicLoading } = useClinic();
  // A aba do chat da equipe fica em pé na borda direita: as telas deixam
  // essa faixa livre para ela não cobrir a bolinha de não lidas e afins
  const dockEdgeWidth = internalDockEdgeWidth(useInternalDock());

  // Garante que o loading não trave a tela se o usuário estiver nas telas públicas de auth.
  // Espera também a empresa: sem isso o app de uma empresa suspensa aparece
  // por um instante antes da tela de acesso indisponível.
  if ((loading || clinicLoading) && showHeader) {
    return <AuthLoadingScreen />;
  }

  // Empresa suspensa: nenhuma tela do app (as mensagens continuam chegando)
  if (showHeader && subscription?.status === "suspended") {
    return <AccessSuspended />;
  }

  return (
    <FloatingChatsProvider>
    <ConversationsProvider>
      <PushNotificationsBridge />
      <PresenceHeartbeat />
      <InternalChatBridge />
      {showHeader && <Header />}
      <main
        className={
          showHeader
            ? "pt-16 h-dvh box-border overflow-hidden flex flex-col"
            : "min-h-screen"
        }
        style={
          showHeader && dockEdgeWidth > 0
            ? {
                paddingRight: dockEdgeWidth,
                // A faixa livre atrás da aba com o mesmo fundo das telas
                backgroundColor: "rgb(var(--c-bg-white))",
              }
            : undefined
        }
      >
        {showHeader && <MaintenanceBanner />}
        {showHeader && <BillingBanner />}
        {showHeader && <AiUsageBanner />}
        {showHeader && <WhatsappSyncBanner />}
        <div className={showHeader ? "min-h-0 flex-1" : undefined}>
        <AppErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/auth/set-password" element={<SetPassword />} />
          
          <Route
            path="/inbox"
            element={
              <RequireAuth>
                <Inbox />
              </RequireAuth>
            }
          >
            <Route index element={<InboxHome />} />
            {/* No celular o índice mostra a lista de conversas; o painel fica aqui */}
            <Route
              path="dashboard"
              element={
                <RequirePermission permission="dashboard.view">
                  <PlanGate feature="analytics">
                    <InboxAnalyticsDashboard />
                  </PlanGate>
                </RequirePermission>
              }
            />
            <Route path="reports" element={<RequirePermission permission="reports.view"><PlanGate feature="analytics"><ReportsPage /></PlanGate></RequirePermission>} />
            <Route path="chat/:id" element={<Chat />} />
            <Route path="team" element={<PlanGate feature="internal_chat"><InternalChatPage /></PlanGate>} />
            <Route path="team/:threadId" element={<PlanGate feature="internal_chat"><InternalChatPage /></PlanGate>} />
            <Route path="tags" element={<Tags />} />
            <Route path="departments" element={<AdminOnly><PlanGate feature="departments"><DepartmentsPage /></PlanGate></AdminOnly>} />
            <Route path="attendants" element={<AdminOnly><AttendantsPage /></AdminOnly>} />
            <Route path="quick-messages" element={<QuickMessagesPage />} />
            <Route path="files" element={<FileLibraryPage />} />
            <Route path="agenda" element={<AgendaPage />} />
            <Route path="catalog" element={<PlanGate feature="catalog"><CatalogPage /></PlanGate>} />
            {INSTAGRAM_POSTS_ENABLED && (
              <Route path="instagram" element={<RequirePermission permission="catalog.manage"><PlanGate feature="catalog"><InstagramPage /></PlanGate></RequirePermission>} />
            )}
            <Route path="agenda/settings" element={<RequirePermission permission="agenda.manage"><AgendaSettingsPage /></RequirePermission>} />
            <Route path="blocked" element={<RequirePermission permission="contacts.block"><BlockedContactsPage /></RequirePermission>} />
            <Route path="tutorials" element={<TutorialsPage />} />
            {/* Sem item no menu: abre pelo aviso "sistema atualizado" do sino */}
            <Route path="novidades" element={<ReleaseNotesPage />} />
            <Route path="leads" element={<PlanGate feature="scheduled_messages"><LeadsKanbanPage /></PlanGate>} />
            <Route path="campaigns" element={<PlanGate feature="scheduled_messages"><ScheduledMessagesPage /></PlanGate>} />
            <Route path="campaigns/templates" element={<PlanGate feature="scheduled_messages"><MetaTemplatesPage /></PlanGate>} />
            <Route path="campaigns/new" element={<PlanGate feature="scheduled_messages"><ScheduledMessageEditorPage /></PlanGate>} />
            <Route path="campaigns/:id" element={<PlanGate feature="scheduled_messages"><ScheduledMessageEditorPage /></PlanGate>} />
            {/* Endereços antigos (Mensagens programadas e Mensagens em massa) */}
            <Route path="scheduled-messages/*" element={<LegacyCampaignRedirect />} />
            <Route path="mass-messages" element={<Navigate to="/inbox/campaigns" replace />} />
            {/* "Campanhas Meta" (desligada) virou Modelos da Meta, dentro de Campanhas */}
            <Route path="marketing-campaigns" element={<Navigate to="/inbox/campaigns/templates" replace />} />

            <Route
              path="settings/integrations/meta"
              element={<AdminOnly><MetaIntegrationsPage /></AdminOnly>}
            />
            <Route
              path="settings/integrations/meta/callback"
              element={<AdminOnly><MetaCallbackPage /></AdminOnly>}
            />
            {/* Volta do login da OLX (endereço cadastrado na OLX) */}
            <Route
              path="settings/integrations/olx/callback"
              element={<AdminOnly><OlxCallbackPage /></AdminOnly>}
            />
            <Route
              path="settings/company"
              element={<AdminOnly><CompanyProfilePage /></AdminOnly>}
            />
            <Route
              path="settings/automations/conversations"
              element={<AdminOnly><ConversationAutomationSettingsPage /></AdminOnly>}
            />
            <Route path="bots" element={<RequirePermission permission="bots.manage"><PlanGate feature="bots"><BotsSettingsPage /></PlanGate></RequirePermission>} />
            {AI_ASSISTANT_ENABLED ? (
              <Route path="ai-assistant" element={<RequirePermission permission="ai.manage"><PlanGate feature="bots"><AiAssistantPage /></PlanGate></RequirePermission>} />
            ) : null}
            <Route path="bots/new" element={<RequirePermission permission="bots.manage"><PlanGate feature="bots"><BotEditorPage mode="new" /></PlanGate></RequirePermission>} />
            <Route
              path="bots/edit/:botId?"
              element={<RequirePermission permission="bots.manage"><PlanGate feature="bots"><BotEditorPage mode="edit" /></PlanGate></RequirePermission>}
            />
            <Route
              path="settings"
              element={
                <Navigate
                  to="/inbox/settings/automations/conversations"
                  replace
                />
              }
            />
          </Route>
          <Route
            path="/contacts"
            element={
              <RequireAuth>
                <RequirePermission permission="contacts.view">
                  <ContactsPage />
                </RequirePermission>
              </RequireAuth>
            }
          />
          <Route path="/" element={<Navigate to="/login" replace />} />
          {/* Endereço desconhecido: volta para o início (o login cuida de quem não está logado) */}
          <Route path="*" element={<Navigate to="/inbox" replace />} />
        </Routes>
        </Suspense>
        </AppErrorBoundary>
        </div>
      </main>
      {/* Conversas em caixas flutuantes, por cima de qualquer tela */}
      {showHeader && <FloatingChatsLayer />}
    </ConversationsProvider>
    </FloatingChatsProvider>
  );
}

export function App() {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ConfirmDialogProvider>
        <BrowserRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
          <ToastContainer position="top-right" autoClose={3000} />
          <Routes>
            <Route
              path="/admin/*"
              element={
                <Suspense fallback={<PageLoading />}>
                  <AdminApp />
                </Suspense>
              }
            />
            <Route
              path="*"
              element={
                <AuthProvider>
                  <ClinicProvider>
                    <RoutedApp />
                  </ClinicProvider>
                </AuthProvider>
              }
            />
          </Routes>
        </BrowserRouter>
      </ConfirmDialogProvider>
    </QueryClientProvider>
  );
}
