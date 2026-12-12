import React, { useEffect, useMemo, useState } from "react";
import { CopyIcon, DownloadIcon, ExternalLinkIcon, InstagramIcon, RotateCcwIcon, SendIcon, SparklesIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { SecureImage } from "../../../components/ui/SecureImage";
import { Toggle } from "../../../components/ui/Toggle";
import { useClinic } from "../../../contexts/ClinicContext";
import { AI_ASSISTANT_ENABLED } from "../../../lib/aiAssistantFlag";
import { AgendaModal, FIELD_CLASS, LABEL_CLASS } from "../../agenda/components/AgendaModal";
import { productPhotoUrl } from "../api/catalog";
import {
  fetchPostContext,
  instagramPhotoBlob,
  recordPostDraft,
  rewriteCaptionWithAi,
  type PostAction,
  type PostContext,
} from "../api/instagramPost";
import { instagramPhotoName } from "../utils/instagramImage";
import { fetchInstagramStatus, publishToInstagram } from "../../instagram/api/instagram";
import type { Product } from "../types";
import {
  INSTAGRAM_CAPTION_MAX,
  INSTAGRAM_MAX_PHOTOS,
  buildInstagramCaption,
} from "../../../../supabase/functions/_shared/instagramPost.ts";

const canShareFiles = () => {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [new File([""], "teste.jpg", { type: "image/jpeg" })] });
  } catch {
    return false;
  }
};

const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
};

const downloadBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/**
 * Post do Instagram (etapa 1): fotos e legenda prontas, o corretor publica.
 * No celular as fotos vão pelo compartilhamento do aparelho; no computador,
 * legenda copiada e fotos baixadas.
 */
export const InstagramPostModal: React.FC<{
  clinicId: string;
  product: Product;
  onClose: () => void;
}> = ({ clinicId, product, onClose }) => {
  const { subscription } = useClinic();
  const aiContracted = AI_ASSISTANT_ENABLED && (subscription?.ai_replies_addon ?? null) !== null;
  const shareSupported = useMemo(canShareFiles, []);

  const [context, setContext] = useState<PostContext | null>(null);
  const [selected, setSelected] = useState<string[]>(() => product.photos.slice(0, INSTAGRAM_MAX_PHOTOS));
  const [fitFrame, setFitFrame] = useState(true);
  const [caption, setCaption] = useState("");
  const [aiRewritten, setAiRewritten] = useState(false);
  const [busy, setBusy] = useState<"prepare" | "download" | "ai" | "publish" | null>(null);
  // Conta do Instagram ligada em Integrações (null = ainda vendo)
  const [igAccount, setIgAccount] = useState<{ connected: boolean; username: string | null } | null>(null);
  // Publicar é público: o primeiro toque pede confirmação
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [publishedLink, setPublishedLink] = useState<string | null>(null);
  // Fotos já preparadas para o compartilhamento (o navegador só abre o
  // compartilhamento logo depois do toque, sem esperar o preparo)
  const [prepared, setPrepared] = useState<File[] | null>(null);

  const baseCaption = useMemo(
    () =>
      context
        ? buildInstagramCaption({ product, segment: context.segment, company: { name: context.name, phone: context.phone } })
        : "",
    [context, product],
  );

  useEffect(() => {
    let alive = true;
    fetchPostContext(clinicId)
      .then((ctx) => alive && setContext(ctx))
      .catch(() => {
        if (!alive) return;
        toast.error("Não foi possível carregar os dados da empresa para a legenda.");
        setContext({ name: null, phone: null, segment: null });
      });
    return () => {
      alive = false;
    };
  }, [clinicId]);

  useEffect(() => {
    let alive = true;
    fetchInstagramStatus(clinicId)
      .then((status) => alive && setIgAccount(status))
      .catch(() => alive && setIgAccount({ connected: false, username: null }));
    return () => {
      alive = false;
    };
  }, [clinicId]);

  useEffect(() => {
    setCaption(baseCaption);
    setAiRewritten(false);
  }, [baseCaption]);

  // Mudou foto ou formato: prepara de novo
  useEffect(() => setPrepared(null), [selected, fitFrame]);
  // Mudou o post: a confirmação vale para o que está na tela
  useEffect(() => setConfirmPublish(false), [selected, caption]);

  const toggle = (path: string) => {
    setSelected((current) => {
      if (current.includes(path)) return current.filter((p) => p !== path);
      if (current.length >= INSTAGRAM_MAX_PHOTOS) {
        toast.info(`O Instagram aceita até ${INSTAGRAM_MAX_PHOTOS} fotos por post.`);
        return current;
      }
      return [...current, path];
    });
  };

  const tooLong = caption.length > INSTAGRAM_CAPTION_MAX;
  const ready = Boolean(context) && selected.length > 0 && caption.trim().length > 0 && !tooLong;

  const record = (action: PostAction) =>
    void recordPostDraft({
      clinicId,
      productId: product.id,
      format: fitFrame ? "4x5" : "original",
      caption: caption.trim(),
      photos: selected,
      aiRewritten,
      action,
    });

  const renderAll = async () => {
    const files: File[] = [];
    for (const [index, path] of selected.entries()) {
      const blob = await instagramPhotoBlob(path, fitFrame);
      files.push(new File([blob], instagramPhotoName(product.code, index), { type: "image/jpeg" }));
    }
    return files;
  };

  const prepare = async () => {
    setBusy("prepare");
    try {
      setPrepared(await renderAll());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível preparar as fotos.");
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (!prepared) return;
    // Nada de await antes do share: o Safari do iPhone só abre o compartilhamento
    // no mesmo instante do toque. A cópia da legenda sai junto.
    if (!navigator.canShare?.({ files: prepared })) {
      toast.error("Este aparelho não compartilha essas fotos. Use Baixar fotos e Copiar legenda.");
      return;
    }
    const sharing = navigator.share({ files: prepared });
    const copying = copyText(caption.trim());
    try {
      await sharing;
      const copied = await copying;
      record("share");
      toast.success(copied ? "Legenda copiada: cole no Instagram ao publicar." : "Fotos enviadas. Copie a legenda abaixo.");
    } catch (error) {
      // Fechar o compartilhamento sem escolher não é erro
      if ((error as DOMException)?.name !== "AbortError") toast.error("Não foi possível abrir o compartilhamento.");
    }
  };

  const copyCaption = async () => {
    if (await copyText(caption.trim())) {
      record("copy");
      toast.success("Legenda copiada.");
    } else {
      toast.error("Não foi possível copiar. Selecione o texto e copie à mão.");
    }
  };

  const download = async () => {
    setBusy("download");
    try {
      const files = prepared ?? (await renderAll());
      for (const file of files) {
        downloadBlob(file, file.name);
        // Alguns navegadores ignoram vários downloads seguidos
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      record("download");
      toast.success(files.length === 1 ? "Foto baixada." : `${files.length} fotos baixadas.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível baixar as fotos.");
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (!confirmPublish) {
      setConfirmPublish(true);
      return;
    }
    setConfirmPublish(false);
    setBusy("publish");
    try {
      // Pela API vai sempre em 4:5: o carrossel corta tudo pelo formato da primeira foto
      const photos: Blob[] = [];
      for (const path of selected) photos.push(await instagramPhotoBlob(path, true));
      const result = await publishToInstagram({
        clinicId,
        productId: product.id,
        caption: caption.trim(),
        photos,
        sourcePhotos: selected,
        aiRewritten,
      });
      setPublishedLink(result.permalink ?? "");
      toast.success("Post publicado no Instagram.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível publicar no Instagram.");
    } finally {
      setBusy(null);
    }
  };

  const rewrite = async () => {
    setBusy("ai");
    try {
      setCaption(await rewriteCaptionWithAi(product.id, caption.trim()));
      setAiRewritten(true);
      toast.success("Legenda reescrita. Confira antes de publicar.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível reescrever a legenda agora.");
    } finally {
      setBusy(null);
    }
  };

  const locked = busy !== null;

  return (
    <AgendaModal
      title="Post do Instagram"
      subtitle={
        igAccount?.connected
          ? `Fotos e legenda prontas. Confira e publique em @${igAccount.username ?? "sua conta"}.`
          : "Fotos e legenda prontas. Você confere e publica no Instagram."
      }
      onClose={onClose}
      width="max-w-3xl"
    >
      <div className="space-y-5">
        <section>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className={LABEL_CLASS}>Fotos do post</span>
            <span className="text-xs text-slate-500">
              {selected.length} de {Math.min(product.photos.length, INSTAGRAM_MAX_PHOTOS)} · toque para tirar ou pôr; a ordem é a dos números
            </span>
          </div>
          {product.photos.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">
              Este cadastro não tem fotos. Adicione fotos para montar o post.
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
              {product.photos.map((path) => {
                const position = selected.indexOf(path);
                const on = position >= 0;
                return (
                  <button
                    key={path}
                    type="button"
                    onClick={() => toggle(path)}
                    disabled={locked}
                    aria-pressed={on}
                    aria-label={on ? `Foto ${position + 1} do post. Tirar do post` : "Pôr esta foto no post"}
                    className={`relative overflow-hidden rounded-xl bg-slate-100 ring-2 transition ${
                      fitFrame ? "aspect-[4/5]" : "aspect-square"
                    } ${on ? "ring-blue-500" : "opacity-50 ring-transparent hover:opacity-80"}`}
                  >
                    <SecureImage
                      src={productPhotoUrl(path)}
                      alt=""
                      loading="lazy"
                      className={`absolute inset-0 h-full w-full ${fitFrame ? "object-contain" : "object-cover"}`}
                    />
                    {on && (
                      <span className="absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-semibold text-white">
                        {position + 1}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
          <div className="mt-3">
            <Toggle
              checked={fitFrame}
              onChange={setFitFrame}
              disabled={locked}
              label="Ajustar ao Instagram"
              helper="Deixa todas as fotos no formato do feed (4:5) sem cortar, com fundo desfocado da própria foto."
            />
          </div>
        </section>

        <section>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label htmlFor="instagram-caption" className={LABEL_CLASS}>
              Legenda
            </label>
            <div className="flex items-center gap-1">
              {caption !== baseCaption && context && (
                <button
                  type="button"
                  onClick={() => {
                    setCaption(baseCaption);
                    setAiRewritten(false);
                  }}
                  disabled={locked}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  <RotateCcwIcon className="h-3.5 w-3.5" />
                  Voltar à original
                </button>
              )}
              {aiContracted && (
                <button
                  type="button"
                  onClick={() => void rewrite()}
                  disabled={locked || !ready}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-50"
                >
                  <SparklesIcon className="h-3.5 w-3.5" />
                  {busy === "ai" ? "Reescrevendo..." : "Reescrever com IA"}
                </button>
              )}
            </div>
          </div>
          <textarea
            id="instagram-caption"
            value={context ? caption : "Montando a legenda..."}
            onChange={(event) => {
              setCaption(event.target.value);
            }}
            disabled={!context || locked}
            rows={12}
            className={`${FIELD_CLASS} font-[inherit] leading-relaxed`}
          />
          <div className="mt-1 flex justify-between gap-2 text-xs">
            <span className="text-slate-500">
              O código no fim liga os comentários a este cadastro. Não tire.
            </span>
            <span className={tooLong ? "font-semibold text-red-600" : "text-slate-500"}>
              {caption.length.toLocaleString("pt-BR")} / {INSTAGRAM_CAPTION_MAX.toLocaleString("pt-BR")}
            </span>
          </div>
        </section>

        {publishedLink !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span className="font-medium">Publicado no Instagram.</span>
            {publishedLink && (
              <a
                href={publishedLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline"
              >
                Ver no Instagram
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}

        {igAccount && !igAccount.connected && (
          <p className="text-xs text-slate-500">
            Para publicar direto daqui,{" "}
            <Link to="/inbox/settings/integrations/meta" className="font-semibold text-blue-700 hover:underline">
              conecte o Instagram da empresa
            </Link>
            .
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            type="button"
            variant="ghost"
            onClick={() => void copyCaption()}
            disabled={!ready || locked}
            className="inline-flex items-center justify-center gap-2 border border-slate-200"
          >
            <CopyIcon className="h-4 w-4" />
            Copiar legenda
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => void download()}
            disabled={!ready || locked}
            className="inline-flex items-center justify-center gap-2 border border-slate-200"
          >
            <DownloadIcon className="h-4 w-4" />
            {busy === "download" ? "Preparando..." : selected.length === 1 ? "Baixar foto" : "Baixar fotos"}
          </Button>
          {shareSupported && (
            <Button
              type="button"
              onClick={() => void (prepared ? share() : prepare())}
              disabled={!ready || locked}
              className="inline-flex items-center justify-center gap-2"
            >
              <SendIcon className="h-4 w-4" />
              {busy === "prepare" ? "Preparando fotos..." : prepared ? "Compartilhar no Instagram" : "Preparar para o Instagram"}
            </Button>
          )}
          {igAccount?.connected && (
            <Button
              type="button"
              onClick={() => void publish()}
              disabled={!ready || locked}
              className={`inline-flex items-center justify-center gap-2 ${confirmPublish ? "bg-pink-600 hover:bg-pink-700" : ""}`}
            >
              <InstagramIcon className="h-4 w-4" />
              {busy === "publish"
                ? "Publicando..."
                : confirmPublish
                  ? `Confirmar: publicar ${selected.length === 1 ? "1 foto" : `${selected.length} fotos`}`
                  : "Publicar no Instagram"}
            </Button>
          )}
        </div>
      </div>
    </AgendaModal>
  );
};
