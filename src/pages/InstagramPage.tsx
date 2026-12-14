import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BookmarkIcon,
  ExternalLinkIcon,
  EyeIcon,
  HeartIcon,
  InfoIcon,
  InstagramIcon,
  MessageCircleIcon,
  RefreshCwIcon,
  SendIcon,
  Share2Icon,
  UsersIcon,
} from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../components/ui/Button";
import PreTitleIcon from "../components/ui/PreTitleIcon";
import { useClinic } from "../contexts/ClinicContext";
import {
  fetchInstagramComments,
  fetchInstagramMedia,
  replyToComment,
  sendPrivateReply,
  type InstagramComment,
  type InstagramMedia,
} from "../modules/instagram/api/instagram";
import { canSendPrivateReply, replyDraft, withMention } from "../modules/instagram/lib/commentReplies";
import { METRIC_HELP, viewsPerPerson, type MetricKey } from "../modules/instagram/lib/metrics";
import { InstagramStories } from "../modules/instagram/components/InstagramStories";

const number = (value: number | null | undefined) =>
  typeof value === "number" ? value.toLocaleString("pt-BR") : "—";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

const METRIC_ICONS: Record<MetricKey, React.ElementType> = {
  reach: UsersIcon,
  views: EyeIcon,
  likes: HeartIcon,
  comments: MessageCircleIcon,
  saved: BookmarkIcon,
  shares: Share2Icon,
};

const Metric: React.FC<{ metric: MetricKey; value: number | null | undefined }> = ({ metric, value }) => {
  const Icon = METRIC_ICONS[metric];
  const { label, help } = METRIC_HELP[metric];
  return (
    <div className="flex items-center gap-1.5 text-xs text-slate-600" title={`${label}: ${help}`}>
      <Icon className="h-3.5 w-3.5 text-slate-400" aria-hidden />
      <span className="font-semibold text-slate-800">{number(value)}</span>
      <span className="sr-only">{label}</span>
    </div>
  );
};

/** Legenda dos números dos posts, fechada por padrão. */
const MetricsLegend: React.FC = () => (
  <details className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
    <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-slate-700">
      <InfoIcon className="h-4 w-4 text-slate-400" aria-hidden />
      O que significa cada número
    </summary>
    <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {(Object.keys(METRIC_HELP) as MetricKey[]).map((metric) => {
        const Icon = METRIC_ICONS[metric];
        return (
          <div key={metric} className="flex gap-2">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            <div>
              <dt className="font-semibold text-slate-800">{METRIC_HELP[metric].label}</dt>
              <dd className="text-xs leading-snug text-slate-600">{METRIC_HELP[metric].help}</dd>
            </div>
          </div>
        );
      })}
    </dl>
    <p className="mt-3 text-xs text-slate-500">A Meta pode levar até 48 horas para fechar os números de um post novo.</p>
  </details>
);

/** Um comentário com a caixa de resposta: no post (marca a pessoa) ou no Direct. */
const CommentItem: React.FC<{
  clinicId: string;
  comment: InstagramComment;
  productName: string | null;
  sentDirect: boolean;
  onSentDirect: () => void;
  onReplied: () => void;
}> = ({ clinicId, comment, productName, sentDirect, onSentDirect, onReplied }) => {
  const [mode, setMode] = useState<"public" | "direct" | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const directAllowed = canSendPrivateReply(comment.timestamp);
  const who = `@${comment.username ?? "alguém"}`;

  const start = (next: "public" | "direct") => {
    setMode(next);
    setText(replyDraft(next, comment.username, productName));
  };

  const send = async () => {
    if (!mode || !text.trim()) return;
    setBusy(true);
    try {
      if (mode === "public") {
        await replyToComment(clinicId, comment.id, withMention(text, comment.username));
        toast.success("Resposta publicada.");
        onReplied();
      } else {
        await sendPrivateReply(clinicId, comment.id, text.trim());
        toast.success("Mensagem enviada no Direct. A conversa aparece no Unxet quando a pessoa responder.");
        onSentDirect();
      }
      setMode(null);
      setText("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível enviar.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-slate-900">{who}</span>
        <span className="text-[11px] text-slate-400">{when(comment.timestamp)}</span>
      </div>
      <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-slate-700">{comment.text}</p>

      {comment.replies.length > 0 && (
        <ul className="mt-2 space-y-1 border-l-2 border-slate-100 pl-3">
          {comment.replies.map((reply) => (
            <li key={reply.id} className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">@{reply.username ?? "alguém"}</span> {reply.text}
            </li>
          ))}
        </ul>
      )}

      {mode ? (
        <div className="mt-2 space-y-2">
          <p className="text-[11px] font-semibold text-slate-500">
            {mode === "public" ? "Resposta pública no post" : `Mensagem no Direct de ${who} (só uma por comentário)`}
          </p>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={3}
            maxLength={1000}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-400 focus:outline-none"
            aria-label={mode === "public" ? `Resposta no post para ${who}` : `Mensagem no Direct para ${who}`}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)} disabled={busy}>
              Cancelar
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void send()}
              disabled={busy || !text.trim()}
              className="inline-flex items-center gap-1"
            >
              {mode === "public" ? (
                <MessageCircleIcon className="h-3.5 w-3.5" />
              ) : (
                <SendIcon className="h-3.5 w-3.5" />
              )}
              {busy ? "Enviando..." : mode === "public" ? "Responder no post" : "Mandar no Direct"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold">
          <button type="button" onClick={() => start("public")} className="text-blue-700 hover:underline">
            Responder
          </button>
          {sentDirect ? (
            <span className="text-emerald-700">Enviado no Direct</span>
          ) : directAllowed ? (
            <button type="button" onClick={() => start("direct")} className="text-blue-700 hover:underline">
              Mandar no Direct
            </button>
          ) : (
            <span
              className="font-normal text-slate-400"
              title="O Instagram só deixa mandar no Direct até 7 dias depois do comentário."
            >
              Direct só até 7 dias após o comentário
            </span>
          )}
        </div>
      )}
    </li>
  );
};

/**
 * Instagram da empresa: últimos posts com métricas, o cadastro ligado pelo
 * "Cód. N" e os comentários, com resposta no post ou no Direct.
 */
const InstagramPage: React.FC = () => {
  const { clinicId } = useClinic();
  const [username, setUsername] = useState<string | null>(null);
  const [media, setMedia] = useState<InstagramMedia[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<InstagramMedia | null>(null);
  const selectedAverage = viewsPerPerson(selected?.metrics?.views, selected?.metrics?.reach);
  const [comments, setComments] = useState<InstagramComment[] | null>(null);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  // Só a resposta do post aberto agora entra no painel (clicou em outro no meio)
  const openPostRef = useRef<string | null>(null);
  // A Meta deixa uma mensagem no Direct por comentário
  const [sentDirect, setSentDirect] = useState<Set<string>>(() => new Set());
  const [tab, setTab] = useState<"posts" | "stories">("posts");
  // Atualizar na aba Stories pede a lista de novo
  const [storiesKey, setStoriesKey] = useState(0);

  const load = useCallback(async () => {
    if (!clinicId) return;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchInstagramMedia(clinicId);
      setUsername(result.username);
      setMedia(result.media);
      setNotConnected(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Não foi possível carregar os posts.";
      if (/Conecte o Instagram/.test(message)) setNotConnected(true);
      else setError(message);
    } finally {
      setLoading(false);
    }
  }, [clinicId]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadComments = useCallback(
    async (post: InstagramMedia) => {
      if (!clinicId) return;
      setCommentsError(null);
      try {
        const list = await fetchInstagramComments(clinicId, post.id);
        if (openPostRef.current === post.id) setComments(list);
      } catch (err) {
        if (openPostRef.current !== post.id) return;
        setCommentsError(err instanceof Error ? err.message : "Não foi possível carregar os comentários.");
      }
    },
    [clinicId],
  );

  const open = (post: InstagramMedia) => {
    openPostRef.current = post.id;
    setSelected(post);
    setComments(null);
    void loadComments(post);
  };

  const body = () => {
    if (notConnected) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm text-slate-600">O Instagram da empresa ainda não está conectado.</p>
          <Link
            to="/inbox/settings/integrations/meta"
            className="mt-3 inline-block rounded-full bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Conectar em Integrações
          </Link>
        </div>
      );
    }
    if (loading && !media) {
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Carregando">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      );
    }
    if (error) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm text-slate-600">{error}</p>
          <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
            Tentar de novo
          </Button>
        </div>
      );
    }
    if (!media?.length) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Nenhum post ainda. Publique pelo Catálogo, no botão do Instagram de cada item.
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <MetricsLegend />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <ul className="grid grid-cols-1 content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {media.map((post) => (
            <li key={post.id}>
              <button
                type="button"
                onClick={() => open(post)}
                aria-pressed={selected?.id === post.id}
                className={`flex w-full flex-col overflow-hidden rounded-2xl border bg-white text-left transition ${
                  selected?.id === post.id ? "border-blue-500 ring-2 ring-blue-100" : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <div className="relative aspect-[4/5] bg-slate-100">
                  {post.imageUrl && (
                    <img src={post.imageUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                  )}
                  {post.fromUnxet && (
                    <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      Pelo Unxet
                    </span>
                  )}
                </div>
                <div className="space-y-2 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-slate-900">
                      {post.product ? post.product.name : post.code ? `Cód. ${post.code}` : "Sem item do Catálogo"}
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-400">{when(post.timestamp)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-y-1">
                    <Metric metric="reach" value={post.metrics?.reach} />
                    <Metric metric="views" value={post.metrics?.views} />
                    <Metric metric="likes" value={post.likes} />
                    <Metric metric="comments" value={post.comments} />
                    <Metric metric="saved" value={post.metrics?.saved} />
                    <Metric metric="shares" value={post.metrics?.shares} />
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>

        <aside className="self-start rounded-2xl border border-slate-200 bg-white p-3 lg:sticky lg:top-0 lg:max-h-[calc(100vh-12rem)] lg:overflow-y-auto">
          {!selected ? (
            <p className="p-6 text-center text-sm text-slate-500">Escolha um post para ver e responder os comentários.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Comentários</h2>
                  <p className="text-xs text-slate-500">
                    {selected.product ? `${selected.product.name} · Cód. ${selected.code}` : "Post sem item do Catálogo"}
                  </p>
                  {!selected.product && (
                    <p className="mt-1 text-[11px] leading-snug text-slate-400">
                      A legenda não tem o "Cód." de um item do Catálogo, então o Unxet não sabe de qual item o post
                      fala. Posts publicados pelo Catálogo já saem com ele.
                    </p>
                  )}
                  {selectedAverage !== null && (
                    <p className="mt-1 text-[11px] leading-snug text-slate-500">
                      Cada pessoa viu este post, em média, {selectedAverage.toLocaleString("pt-BR")}{" "}
                      {selectedAverage === 1 ? "vez" : "vezes"}.
                    </p>
                  )}
                </div>
                {selected.permalink && (
                  <a
                    href={selected.permalink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Abrir post
                    <ExternalLinkIcon className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              {commentsError ? (
                <p className="text-sm text-red-600">{commentsError}</p>
              ) : comments === null ? (
                <p className="text-sm text-slate-500">Carregando comentários...</p>
              ) : comments.length === 0 ? (
                <p className="text-sm text-slate-500">Nenhum comentário neste post.</p>
              ) : (
                <ul className="space-y-2">
                  {comments.map((comment) => (
                    <CommentItem
                      key={comment.id}
                      clinicId={clinicId ?? ""}
                      comment={comment}
                      productName={selected.product?.name ?? null}
                      sentDirect={sentDirect.has(comment.id)}
                      onSentDirect={() => setSentDirect((current) => new Set(current).add(comment.id))}
                      onReplied={() => void loadComments(selected)}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}
        </aside>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="border-b bg-white px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <PreTitleIcon icon={InstagramIcon} />
            <div>
              <h1 className="text-2xl font-semibold text-gray-900">Instagram</h1>
              <p className="mt-1 text-sm text-gray-500">
                {username ? `@${username} · ` : ""}Posts, stories, resultados e comentários. Responda no post ou no Direct.
              </p>
            </div>
          </div>
          {!notConnected && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => (tab === "stories" ? setStoriesKey((key) => key + 1) : void load())}
              disabled={tab === "posts" && loading}
              className="inline-flex items-center gap-2 border border-slate-200"
            >
              <RefreshCwIcon className={`h-4 w-4 ${tab === "posts" && loading ? "animate-spin" : ""}`} />
              Atualizar
            </Button>
          )}
        </div>
        {!notConnected && (
          <div className="mt-5 flex gap-1" role="tablist" aria-label="Conteúdo do Instagram">
            {(
              [
                ["posts", "Posts"],
                ["stories", "Stories"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                onClick={() => setTab(value)}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                  tab === value ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        {tab === "stories" && !notConnected && clinicId ? (
          <InstagramStories key={clinicId} clinicId={clinicId} refreshKey={storiesKey} />
        ) : (
          body()
        )}
      </div>
    </div>
  );
};

export default InstagramPage;
