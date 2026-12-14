import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  EyeIcon,
  FastForwardIcon,
  InfoIcon,
  LogOutIcon,
  MessageSquareIcon,
  Share2Icon,
  UserPlusIcon,
  UserRoundSearchIcon,
  UsersIcon,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { fetchInstagramStories, type InstagramStory } from "../api/instagram";
import { STORY_METRIC_HELP, isStoryLive, type StoryMetricKey } from "../lib/metrics";

const ICONS: Record<StoryMetricKey, React.ElementType> = {
  reach: UsersIcon,
  views: EyeIcon,
  replies: MessageSquareIcon,
  shares: Share2Icon,
  profile_visits: UserRoundSearchIcon,
  follows: UserPlusIcon,
  taps_forward: ArrowRightIcon,
  taps_back: ArrowLeftIcon,
  exits: LogOutIcon,
  swipes_forward: FastForwardIcon,
};

const RESULT_METRICS: StoryMetricKey[] = ["reach", "views", "replies", "shares", "profile_visits", "follows"];
const NAVIGATION_METRICS: StoryMetricKey[] = ["taps_forward", "taps_back", "exits", "swipes_forward"];

const number = (value: number | null | undefined) =>
  typeof value === "number" ? value.toLocaleString("pt-BR") : "—";

const dateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "";

const StoryMetric: React.FC<{ metric: StoryMetricKey; value: number | null }> = ({ metric, value }) => {
  const Icon = ICONS[metric];
  const { label, help } = STORY_METRIC_HELP[metric];
  return (
    <div className="flex items-center gap-1.5 text-xs text-slate-600" title={`${label}: ${help}`}>
      <Icon className="h-3.5 w-3.5 text-slate-400" aria-hidden />
      <span className="font-semibold text-slate-800">{number(value)}</span>
      <span className="sr-only">{label}</span>
    </div>
  );
};

const StoriesLegend: React.FC = () => (
  <details className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm">
    <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold text-slate-700">
      <InfoIcon className="h-4 w-4 text-slate-400" aria-hidden />
      Como funcionam os números dos stories
    </summary>
    <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {(Object.keys(STORY_METRIC_HELP) as StoryMetricKey[]).map((metric) => {
        const Icon = ICONS[metric];
        return (
          <div key={metric} className="flex gap-2">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
            <div>
              <dt className="font-semibold text-slate-800">{STORY_METRIC_HELP[metric].label}</dt>
              <dd className="text-xs leading-snug text-slate-600">{STORY_METRIC_HELP[metric].help}</dd>
            </div>
          </div>
        );
      })}
    </dl>
    <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-500">
      <li>
        O Instagram só informa os números enquanto o story está no ar (24 horas). O Unxet lê de hora em hora e guarda a
        última leitura.
      </li>
      <li>Stories publicados antes de conectar o Instagram ao Unxet, ou que já saíram do ar, não aparecem.</li>
      <li>Quando um número é menor que 5, o Instagram não informa: aparece "—".</li>
    </ul>
  </details>
);

/** Aba Stories do menu Instagram: últimos 30 dias, com a última leitura dos números. */
export const InstagramStories: React.FC<{ clinicId: string; refreshKey: number }> = ({ clinicId, refreshKey }) => {
  const [stories, setStories] = useState<InstagramStory[] | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Só a última busca entra na tela (empresa trocada ou Atualizar no meio)
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fetchInstagramStories(clinicId);
      if (request !== requestRef.current) return;
      setStories(result.stories);
      setWarning(result.warning);
    } catch (err) {
      if (request !== requestRef.current) return;
      setError(err instanceof Error ? err.message : "Não foi possível carregar os stories.");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [clinicId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (loading && !stories) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Carregando">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="h-52 animate-pulse rounded-2xl border border-slate-200 bg-white" />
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

  return (
    <div className="space-y-4">
      <StoriesLegend />
      {warning && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">{warning}</p>
      )}
      {!stories?.length ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Nenhum story guardado ainda. Os stories que a conta publicar daqui para frente aparecem aqui, com os números
          das 24 horas em que ficaram no ar.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {stories.map((story) => {
            const live = isStoryLive(story.posted_at);
            return (
              <li key={story.story_id} className="flex overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <div className="relative w-28 shrink-0 bg-slate-100">
                  <div className="aspect-[9/16]">
                    {story.imageUrl && (
                      <img src={story.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                    )}
                  </div>
                  <span
                    className={`absolute left-1.5 top-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      live ? "bg-emerald-600 text-white" : "bg-white/90 text-slate-600"
                    }`}
                  >
                    {live ? "No ar" : "Encerrado"}
                  </span>
                </div>
                <div className="min-w-0 flex-1 space-y-2 p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {story.media_type === "VIDEO" ? "Vídeo" : "Foto"} · {dateTime(story.posted_at)}
                    </span>
                    {story.permalink && live && (
                      <a
                        href={story.permalink}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-xs font-semibold text-blue-700 hover:underline"
                      >
                        Abrir
                      </a>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
                    {RESULT_METRICS.map((metric) => (
                      <StoryMetric key={metric} metric={metric} value={story[metric]} />
                    ))}
                  </div>
                  <div className="border-t border-slate-100 pt-2">
                    <p className="mb-1 text-[11px] font-semibold text-slate-500">O que fizeram depois de ver</p>
                    <div className="grid grid-cols-4 gap-x-2">
                      {NAVIGATION_METRICS.map((metric) => (
                        <StoryMetric key={metric} metric={metric} value={story[metric]} />
                      ))}
                    </div>
                  </div>
                  {story.last_read_at && (
                    <p className="text-[11px] text-slate-400">
                      Atualizado em {dateTime(story.last_read_at)}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
