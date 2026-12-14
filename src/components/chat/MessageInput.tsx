import React, { useState, useRef, useEffect, useLayoutEffect, useMemo } from "react";
import {
  SendIcon,
  PaperclipIcon,
  SmileIcon,
  ImageIcon,
  FileIcon,
  LockIcon,
  MicIcon,
  MessageSquareTextIcon,
  ContactIcon,
  FolderOpenIcon,
  PackageIcon,
  Trash2Icon,
  MapPinIcon,
  StickerIcon,
  BanknoteIcon,
} from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../ui/Button";
import { supabase } from "../../lib/supabaseClient";
import { useClinic } from "../../contexts/ClinicContext";
import { EmojiPicker } from "./EmojiPicker";
import { QuickMessagesPicker } from "./QuickMessagesPicker";
import { QuickMessageSlashMenu } from "./QuickMessageSlashMenu";
import {
  filterQuickMessages,
  findSlashToken,
} from "../../lib/quickMessageSlash";
import type { QuickMessage } from "../../services/quickMessages";
import { compressImageFile } from "../../lib/imageUtils";
import { storageContentType, storageFile } from "../../services/fileLibrary";
import type { SharedContact } from "../../lib/sharedContact";
import { ShareContactModal } from "./ShareContactModal";
import { ShareLocationModal } from "./ShareLocationModal";
import { SharePixModal } from "./SharePixModal";
import { StickerPicker } from "./StickerPicker";
import type { SharedLocation } from "../../lib/sharedLocation";
import { AttachmentTray, type PendingAttachment } from "./AttachmentTray";
import { FileLibraryPicker, type PickedFile } from "./FileLibraryPicker";
import { ProductPicker } from "../../modules/catalog/components/ProductPicker";
import { productPhotoUrl } from "../../modules/catalog/api/catalog";
import type { Product } from "../../modules/catalog/types";
import { productMessages } from "../../modules/catalog/utils/catalog";
import { useHasActiveProducts } from "../../modules/catalog/hooks/useCatalog";
import { segmentInfo } from "../../../supabase/functions/_shared/catalogSegments.ts";
import { QuotedMessage } from "./QuotedMessage";
import { CloseButton } from "../ui/CloseButton";
import { SpellcheckLayer } from "../../modules/spellcheck/components/SpellcheckLayer";
import type { MessageReplyPreview } from "../../types";

const MAX_AUDIO_FILE_BYTES = 16 * 1024 * 1024;
// Limite de documento do WhatsApp
const MAX_DOCUMENT_FILE_BYTES = 100 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
// Vídeo vai como vídeo pelo WhatsApp via QR Code (a Evolution baixa o arquivo)
const MAX_VIDEO_FILE_BYTES = 64 * 1024 * 1024;
const VIDEO_EXTENSIONS: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", "3gp": "video/3gpp" };

/** MP4/3GP: "ftyp" nos bytes 4 a 7 (formato ISO de mídia). */
const looksLikeIsoVideo = (header: Uint8Array) =>
  header.length >= 8 &&
  header[4] === 0x66 &&
  header[5] === 0x74 &&
  header[6] === 0x79 &&
  header[7] === 0x70;

/**
 * Tem modal ou menu aberto na tela? (alguns ficam sempre no DOM, escondidos
 * com aria-hidden ou display: none: esses não contam)
 */
const hasOpenOverlay = () =>
  Array.from(document.querySelectorAll('[role="dialog"], [role="menu"]')).some(
    (element) =>
      !element.closest('[aria-hidden="true"]') &&
      element.getClientRects().length > 0,
  );

type SendableInput =
  | string
  | {
      type: "text" | "image" | "audio" | "document" | "contact" | "location" | "sticker";
      text?: string;
      mediaUrl?: string;
      mediaMimeType?: string;
      filename?: string;
      fileSize?: number;
      contact?: SharedContact;
      location?: SharedLocation;
    };

interface MessageInputProps {
  onSend: (input: SendableInput) => void;
  // envio de cartão de contato (só WhatsApp)
  allowContacts?: boolean;
  // vídeo e localização (só WhatsApp via QR Code)
  allowVideos?: boolean;
  allowLocation?: boolean;
  // figurinhas (só WhatsApp via QR Code)
  allowStickers?: boolean;
  // Canal aceita legenda em imagem e documento (WhatsApp). Nos outros, o
  // texto vai como mensagem separada depois dos arquivos
  captionsSupported?: boolean;
  // Canal só de texto (chat da OLX): sem anexos, áudio, figurinhas e afins
  textOnly?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  draft?: string;
  onDraftChange?: (value: string) => void;
  quickMessages?: QuickMessage[];
  quickMessagesLoading?: boolean;
  // Caixa flutuante: sem os tamanhos maiores de telas largas
  compact?: boolean;
  onRecordingStateChange?: (state: {
    isRecording: boolean;
    isSendingAudio: boolean;
    recordSeconds: number;
  }) => void;
  // Respondendo a uma mensagem (menu da setinha no balão)
  replyingTo?: MessageReplyPreview | null;
  replyContactName?: string;
  onCancelReply?: () => void;
}

type AllowedImageMime = "image/jpeg" | "image/png";
type AllowedAudioMime =
  | "audio/aac"
  | "audio/amr"
  | "audio/mpeg"
  | "audio/mp4"
  | "audio/ogg";
type AllowedDocumentMime =
  | "text/plain"
  | "application/xml"
  | "application/x-ofx"
  | "text/csv"
  | "application/x-pkcs12"
  | "application/pdf"
  | "application/msword"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "application/vnd.ms-excel"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "application/vnd.ms-powerpoint"
  | "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export const MessageInput: React.FC<MessageInputProps> = ({
  onSend,
  allowContacts = false,
  allowVideos = false,
  allowLocation = false,
  allowStickers = false,
  captionsSupported = true,
  textOnly = false,
  disabled = false,
  disabledReason,
  draft,
  onDraftChange,
  quickMessages = [],
  quickMessagesLoading = false,
  onRecordingStateChange,
  compact = false,
  replyingTo = null,
  replyContactName,
  onCancelReply,
}) => {
  const [internalMessage, setInternalMessage] = useState("");
  // Classes de telas largas (sm:) ficam de fora na caixa flutuante
  const sm = (classes: string) => (compact ? "" : classes);
  const [showEmojis, setShowEmojis] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [showQuickMessages, setShowQuickMessages] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showPixModal, setShowPixModal] = useState(false);
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [showFileLibrary, setShowFileLibrary] = useState(false);
  const [showProducts, setShowProducts] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isSendingAudio, setIsSendingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAttachment[]
  >([]);
  const pendingRef = useRef(pendingAttachments);
  pendingRef.current = pendingAttachments;
  const [sendingAttachments, setSendingAttachments] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hasAttachments = pendingAttachments.length > 0;

  // Escolheu "Responder": o cursor vai para o campo. Espera o menu da
  // mensagem fechar, porque ele devolve o foco para a setinha ao fechar.
  useEffect(() => {
    if (!replyingTo) return;
    textareaRef.current?.focus();
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 150);
    return () => window.clearTimeout(timer);
  }, [replyingTo]);

  // Esc cancela a resposta citada, como no WhatsApp, mesmo com o foco fora
  // do campo. Esc de modal ou menu aberto continua fechando só ele.
  useEffect(() => {
    if (!replyingTo || !onCancelReply) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (hasOpenOverlay()) return;
      onCancelReply();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [replyingTo, onCancelReply]);

  // Libera as prévias das imagens ao sair da conversa
  useEffect(
    () => () => {
      pendingRef.current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    },
    [],
  );

  const pickerRef = useRef<HTMLDivElement | null>(null);
  const attachmentsRef = useRef<HTMLDivElement | null>(null);
  const quickMessagesRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { clinicId, clinic, hasFeature } = useClinic();
  // "Produto" no anexo: só com o Catálogo no plano e pelo menos um produto ativo
  const catalogSegment = clinic?.segment;
  const catalogOn = hasFeature("catalog");
  const hasProducts = useHasActiveProducts(clinicId ?? null, catalogOn && !disabled);
  const productLabel = segmentInfo(catalogSegment).singular.replace(/^./, (c) => c.toUpperCase());
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  // Gravação cancelada: ao parar, o áudio é descartado em vez de enviado
  const discardRecordingRef = useRef(false);
  const message = draft ?? internalMessage;
  const setMessage = onDraftChange ?? setInternalMessage;

  // Atalho "/" para mensagens rápidas sem abrir o menu de anexos
  const [caret, setCaret] = useState(0);
  const [inputFocused, setInputFocused] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [dismissedSlashAt, setDismissedSlashAt] = useState<number | null>(
    null,
  );
  const slashToken = useMemo(
    () =>
      disabled || !inputFocused ? null : findSlashToken(message, caret),
    [disabled, inputFocused, message, caret],
  );
  const slashMatches = useMemo(
    () => (slashToken ? filterQuickMessages(quickMessages, slashToken.query) : []),
    [quickMessages, slashToken],
  );
  // Sem resultado para o que foi digitado, o menu some para não atrapalhar
  const slashOpen = Boolean(
    slashToken &&
      dismissedSlashAt !== slashToken.start &&
      (quickMessagesLoading ||
        slashMatches.length > 0 ||
        (quickMessages.length === 0 && !slashToken.query)),
  );

  useEffect(() => {
    setSlashIndex(0);
  }, [slashToken?.start, slashToken?.query]);

  useEffect(() => {
    if (!slashToken) setDismissedSlashAt(null);
  }, [slashToken]);

  const applySlashQuickMessage = (item: QuickMessage) => {
    if (!slashToken) return;
    const next =
      message.slice(0, slashToken.start) + item.message + message.slice(caret);
    const nextCaret = slashToken.start + item.message.length;
    setMessage(next);
    setCaret(nextCaret);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  // O campo cresce com o texto até o max-h; só depois disso aparece a rolagem
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const borders = el.offsetHeight - el.clientHeight;
    const maxHeight = parseFloat(getComputedStyle(el).maxHeight) || Infinity;
    const needed = el.scrollHeight + borders;
    el.style.height = `${Math.min(needed, maxHeight)}px`;
    el.style.overflowY = needed > maxHeight ? "auto" : "hidden";
  }, [message]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;

      if (pickerRef.current && pickerRef.current.contains(target)) return;
      if (attachmentsRef.current && attachmentsRef.current.contains(target))
        return;
      if (
        quickMessagesRef.current &&
        quickMessagesRef.current.contains(target)
      ) {
        return;
      }

      setShowEmojis(false);
      setShowAttachments(false);
      setShowQuickMessages(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!disabled) return;

    // Sem permissão para responder: os anexos da fila são descartados
    setPendingAttachments((current) => {
      current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      return current.length ? [] : current;
    });

    setShowEmojis(false);
    setShowAttachments(false);
    setShowQuickMessages(false);

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      // Perdeu a permissão de responder no meio da gravação: não envia
      discardRecordingRef.current = true;
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // gravador já encerrado: nada a fazer
      }
    }
    stopStreamTracks();
    setIsRecording(false);
    setIsSendingAudio(false);
  }, [disabled]);

  useEffect(
    () => () => {
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        // Saiu da conversa gravando: o áudio pela metade não é enviado
        discardRecordingRef.current = true;
        mediaRecorderRef.current.stop();
      }
      stopStreamTracks();
    },
    [],
  );

  useEffect(() => {
    if (!isRecording) {
      setRecordSeconds(0);
      return undefined;
    }
    const id = window.setInterval(
      () => setRecordSeconds((seconds) => seconds + 1),
      1000,
    );
    return () => window.clearInterval(id);
  }, [isRecording]);

  useEffect(() => {
    onRecordingStateChange?.({
      isRecording,
      isSendingAudio,
      recordSeconds,
    });
  }, [isRecording, isSendingAudio, onRecordingStateChange, recordSeconds]);

  const stopStreamTracks = () => {
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;

    if (pendingRef.current.length > 0) {
      void sendAttachments();
      return;
    }

    if (message.trim()) {
      onSend(message.trim());
      setMessage("");
      setShowEmojis(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (slashOpen && slashToken) {
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedSlashAt(slashToken.start);
        return;
      }
      if (slashMatches.length > 0 && !quickMessagesLoading) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const step = e.key === "ArrowDown" ? 1 : -1;
          setSlashIndex(
            (current) =>
              (current + step + slashMatches.length) % slashMatches.length,
          );
          return;
        }
        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
          e.preventDefault();
          const item = slashMatches[slashIndex] ?? slashMatches[0];
          if (item) applySlashQuickMessage(item);
          return;
        }
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleEmojiClick = (emoji: string) => {
    if (disabled) return;

    setMessage(`${message}${emoji}`);
  };

  const normalizeMimeType = (value?: string | null) =>
    (value || "").toLowerCase().trim();

  const getExtension = (filename: string) =>
    filename.split(".").pop()?.toLowerCase() || "";

  const isZipSignature = (bytes: Uint8Array) =>
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  const isOleSignature = (bytes: Uint8Array) =>
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1;

  const detectRealImageMimeType = async (
    file: File,
  ): Promise<AllowedImageMime | null> => {
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());

    const isJpeg =
      header.length >= 3 &&
      header[0] === 0xff &&
      header[1] === 0xd8 &&
      header[2] === 0xff;

    if (isJpeg) return "image/jpeg";

    const isPng =
      header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a;

    if (isPng) return "image/png";

    return null;
  };

  const validateAudioFile = async (
    file: File,
  ): Promise<{ mimeType: AllowedAudioMime; extension: string } | null> => {
    const mimeType = normalizeMimeType(file.type);
    const extension = getExtension(file.name);
    const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());

    const isOgg =
      header.length >= 4 &&
      header[0] === 0x4f &&
      header[1] === 0x67 &&
      header[2] === 0x67 &&
      header[3] === 0x53;

    if (
      isOgg &&
      extension === "ogg" &&
      (mimeType === "audio/ogg" || mimeType === "application/ogg")
    ) {
      return { mimeType: "audio/ogg", extension: "ogg" };
    }

    const isAmr =
      header.length >= 6 &&
      header[0] === 0x23 &&
      header[1] === 0x21 &&
      header[2] === 0x41 &&
      header[3] === 0x4d &&
      header[4] === 0x52 &&
      header[5] === 0x0a;

    if (isAmr && extension === "amr" && mimeType === "audio/amr") {
      return { mimeType: "audio/amr", extension: "amr" };
    }

    const isAacAdts =
      header.length >= 2 &&
      header[0] === 0xff &&
      (header[1] === 0xf1 || header[1] === 0xf9);

    if (
      isAacAdts &&
      extension === "aac" &&
      (mimeType === "audio/aac" || mimeType === "audio/x-aac")
    ) {
      return { mimeType: "audio/aac", extension: "aac" };
    }

    const isMp3 =
      (header.length >= 3 &&
        header[0] === 0x49 &&
        header[1] === 0x44 &&
        header[2] === 0x33) ||
      (header.length >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0);

    if (
      isMp3 &&
      extension === "mp3" &&
      (mimeType === "audio/mpeg" || mimeType === "audio/mp3")
    ) {
      return { mimeType: "audio/mpeg", extension: "mp3" };
    }

    const box = new TextDecoder().decode(header.slice(4, 12));
    const isM4a =
      header.length >= 12 &&
      box.startsWith("ftyp") &&
      extension === "m4a" &&
      (mimeType === "audio/mp4" ||
        mimeType === "audio/x-m4a" ||
        mimeType === "audio/m4a");

    if (isM4a) {
      return { mimeType: "audio/mp4", extension: "m4a" };
    }

    return null;
  };

  const looksLikeXml = (bytes: Uint8Array) => {
    // UTF-16 (com BOM) também é XML válido
    if (bytes.length >= 2) {
      const utf16 =
        (bytes[0] === 0xff && bytes[1] === 0xfe) ||
        (bytes[0] === 0xfe && bytes[1] === 0xff);
      if (utf16) return true;
    }
    let start = 0;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      start = 3;
    }
    while (start < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[start])) {
      start += 1;
    }
    return bytes[start] === 0x3c;
  };

  const startsWithOfxHeader = (bytes: Uint8Array) => {
    let start = 0;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      start = 3;
    }
    while (start < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[start])) {
      start += 1;
    }
    const text = String.fromCharCode(...bytes.slice(start, start + 9));
    return text.toUpperCase() === "OFXHEADER";
  };

  // Vídeo MP4/3GP pela extensão e pela assinatura do arquivo
  const detectVideoMimeType = async (file: File): Promise<string | null> => {
    const extension = getExtension(file.name);
    const fromExtension = VIDEO_EXTENSIONS[extension];
    const declared = normalizeMimeType(file.type);
    if (!fromExtension && declared !== "video/mp4" && declared !== "video/3gpp") return null;
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    if (!looksLikeIsoVideo(header)) return null;
    return fromExtension ?? declared;
  };

  const validateDocumentFile = async (
    file: File,
  ): Promise<{ mimeType: AllowedDocumentMime; extension: string } | null> => {
    const mimeType = normalizeMimeType(file.type);
    const extension = getExtension(file.name);
    const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());

    const isPdf =
      header.length >= 5 &&
      header[0] === 0x25 &&
      header[1] === 0x50 &&
      header[2] === 0x44 &&
      header[3] === 0x46 &&
      header[4] === 0x2d;

    if (isPdf && extension === "pdf" && mimeType === "application/pdf") {
      return { mimeType: "application/pdf", extension: "pdf" };
    }

    const isTxt = extension === "txt" && mimeType === "text/plain";
    if (isTxt) {
      return { mimeType: "text/plain", extension: "txt" };
    }

    // XML (ex.: nota fiscal): o navegador informa text/xml, application/xml
    // ou nada, conforme o sistema. O conteúdo precisa começar como XML.
    if (
      extension === "xml" &&
      (mimeType === "" || mimeType === "text/xml" || mimeType === "application/xml") &&
      looksLikeXml(header)
    ) {
      return { mimeType: "application/xml", extension: "xml" };
    }

    // OFX (extrato bancário): o navegador quase nunca informa o tipo, então
    // vale a extensão e o começo do arquivo (cabeçalho OFXHEADER ou XML).
    if (extension === "ofx" && (startsWithOfxHeader(header) || looksLikeXml(header))) {
      return { mimeType: "application/x-ofx", extension: "ofx" };
    }

    // CSV: texto sem assinatura própria, e o navegador informa text/csv,
    // tipo de Excel ou nada. Vale a extensão, desde que não seja um binário.
    if (
      extension === "csv" &&
      !isZipSignature(header) &&
      !isOleSignature(header) &&
      !header.slice(0, 32).includes(0x00)
    ) {
      return { mimeType: "text/csv", extension: "csv" };
    }

    // PFX (certificado digital): arquivo PKCS#12, que sempre começa com 0x30.
    if (extension === "pfx" && header[0] === 0x30) {
      return { mimeType: "application/x-pkcs12", extension: "pfx" };
    }

    // Office: o tipo informado pelo navegador depende de ter o Office
    // instalado (sem ele vem vazio), então valem a extensão e a assinatura.
    const isOle = isOleSignature(header);
    if (isOle) {
      if (extension === "doc") {
        return { mimeType: "application/msword", extension: "doc" };
      }

      if (extension === "xls") {
        return { mimeType: "application/vnd.ms-excel", extension: "xls" };
      }

      if (extension === "ppt") {
        return { mimeType: "application/vnd.ms-powerpoint", extension: "ppt" };
      }
    }

    const isZip = isZipSignature(header);
    if (isZip) {
      if (extension === "docx") {
        return {
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          extension: "docx",
        };
      }

      if (extension === "xlsx") {
        return {
          mimeType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          extension: "xlsx",
        };
      }

      if (extension === "pptx") {
        return {
          mimeType:
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          extension: "pptx",
        };
      }
    }

    return null;
  };

  const convertWebmToOgg = async (webmBlob: Blob): Promise<Blob> => {
    const fd = new FormData();
    fd.append("file", webmBlob, `voice-${Date.now()}.webm`);

    // A conversão passa pela edge function para não expor a chave do conversor
    const { data, error } = await supabase.functions.invoke("convert-audio", {
      body: fd,
    });

    if (error) {
      const response = (error as { context?: Response }).context;
      const maybeJson = await response?.json?.().catch(() => null);
      const msg =
        maybeJson?.error ||
        `Falha ao converter áudio${response?.status ? ` (HTTP ${response.status})` : ""}`;
      throw new Error(msg);
    }

    const oggBlob = data instanceof Blob ? data : null;

    if (!oggBlob || oggBlob.size === 0) {
      throw new Error("Conversão retornou arquivo vazio");
    }

    return oggBlob;
  };

  const uploadFileToSupabase = async (
    file: File,
    kind: "image" | "audio" | "document",
    options?: {
      contentType?: string;
      extension?: string;
    },
  ) => {
    const extFromName = file.name.split(".").pop();
    const defaultExt =
      kind === "image" ? "jpg" : kind === "audio" ? "mp3" : "bin";

    const fileExt = (
      options?.extension ||
      extFromName ||
      defaultExt
    ).toLowerCase();
    const fileName = `${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}.${fileExt}`;

    const folder =
      kind === "image"
        ? "outbound-images"
        : kind === "audio"
          ? "outbound-audios"
          : "outbound-documents";

    // O Storage só aceita upload na pasta da clínica do usuário
    if (!clinicId) {
      throw new Error("Clínica não identificada para o upload.");
    }
    const filePath = `${clinicId}/${folder}/${fileName}`;

    const contentType = storageContentType(
      options?.contentType ||
        file.type ||
        (kind === "image"
          ? "image/jpeg"
          : kind === "audio"
            ? "audio/mpeg"
            : "application/octet-stream"),
    );
    const { error: uploadError } = await supabase.storage
      .from("whatsapp-media")
      .upload(filePath, storageFile(file, contentType), {
        cacheControl: "3600",
        upsert: false,
        contentType,
      });

    if (uploadError) {
      console.error("Erro ao fazer upload no Storage:", uploadError);
      throw uploadError;
    }

    const { data: publicData } = supabase.storage
      .from("whatsapp-media")
      .getPublicUrl(filePath);

    const publicUrl = publicData.publicUrl;

    return { publicUrl, path: filePath };
  };

  const sendAudioBlob = async (blob: Blob) => {
    if (disabled) return;
    if (!blob || blob.size === 0) return;

    const oggBlob = await convertWebmToOgg(blob);

    const oggFile = new File([oggBlob], `audio-${Date.now()}.ogg`, {
      type: "audio/ogg",
    });

    const { publicUrl } = await uploadFileToSupabase(oggFile, "audio", {
      contentType: "audio/ogg",
      extension: "ogg",
    });

    onSend({
      type: "audio",
      mediaUrl: publicUrl,
      mediaMimeType: "audio/ogg",
    });
  };

  const startRecording = async () => {
    if (disabled) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      toast.error("Seu navegador não permite gravação de áudio.");
      return;
    }

    try {
      setShowAttachments(false);
      setShowEmojis(false);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;

      const preferredMime = MediaRecorder.isTypeSupported(
        "audio/webm;codecs=opus",
      )
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";

      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      discardRecordingRef.current = false;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        if (discardRecordingRef.current) {
          discardRecordingRef.current = false;
          chunksRef.current = [];
          setIsRecording(false);
          stopStreamTracks();
          return;
        }
        try {
          setIsSendingAudio(true);

          const blob = new Blob(chunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });

          await sendAudioBlob(blob);
        } catch (err) {
          console.error("Erro ao finalizar gravação:", err);
          toast.error("Não foi possível enviar o áudio.");
        } finally {
          setIsRecording(false);
          setIsSendingAudio(false);
          stopStreamTracks();
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
    } catch (err) {
      console.error("Erro ao iniciar gravação:", err);
      toast.error("Não foi possível acessar o microfone.");
      stopStreamTracks();
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    setIsRecording(false);
    recorder.stop();
  };

  /** Para de gravar e joga o áudio fora, sem enviar. */
  const cancelRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    discardRecordingRef.current = true;
    setIsRecording(false);
    recorder.stop();
    toast.info("Gravação cancelada. O áudio não foi enviado.");
  };

  // Esc cancela a gravação de qualquer lugar da tela
  useEffect(() => {
    if (!isRecording) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancelRecording();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isRecording]);

  const handlePrimaryClick = () => {
    if (disabled) return;

    const hasText = Boolean(message.trim());

    if (pendingRef.current.length > 0) {
      void sendAttachments();
      return;
    }

    if (hasText) {
      onSend(message.trim());
      setMessage("");
      setShowEmojis(false);
      return;
    }

    if (isRecording) {
      stopRecording();
      return;
    }

    if (textOnly) return;
    startRecording();
  };

  const handleAttachmentClick = () => {
    if (disabled) return;

    setShowAttachments((prev) => !prev);
    setShowEmojis(false);
    setShowQuickMessages(false);
  };

  const handleImageOption = () => {
    if (disabled) return;

    setShowAttachments(false);
    fileInputRef.current?.click();
  };

  const handleAudioOption = () => {
    if (disabled) return;

    setShowAttachments(false);
    audioInputRef.current?.click();
  };

  const openQuickMessagesPicker = (
    event?: React.MouseEvent<HTMLButtonElement>,
  ) => {
    if (disabled) return;

    event?.preventDefault();
    event?.stopPropagation();

    setShowEmojis(false);
    setShowAttachments(false);

    requestAnimationFrame(() => {
      setShowQuickMessages(true);
    });
  };

  // Imagens e documentos ficam na fila até o atendente clicar em enviar
  const addFiles = async (files: File[]) => {
    if (disabled || files.length === 0) return;
    if (textOnly) {
      toast.info("O chat da OLX só aceita mensagens de texto.");
      return;
    }

    const room = MAX_ATTACHMENTS - pendingRef.current.length;
    if (room <= 0) {
      toast.info(`Dá para anexar até ${MAX_ATTACHMENTS} arquivos por vez.`);
      return;
    }
    if (files.length > room) {
      toast.info(`Dá para anexar até ${MAX_ATTACHMENTS} arquivos por vez.`);
    }

    const accepted: PendingAttachment[] = [];
    let rejected = 0;
    let rejectedLargeVideos = 0;

    for (const file of files.slice(0, room)) {
      const imageMime = await detectRealImageMimeType(file);
      if (imageMime) {
        const compressed = await compressImageFile(file, imageMime);
        accepted.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: "image",
          file: compressed.file,
          mimeType: compressed.mimeType,
          extension: compressed.extension,
          previewUrl: URL.createObjectURL(compressed.file),
        });
        continue;
      }

      const videoMime = allowVideos ? await detectVideoMimeType(file) : null;
      if (videoMime) {
        if (file.size > MAX_VIDEO_FILE_BYTES) {
          rejectedLargeVideos += 1;
          continue;
        }
        accepted.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: "video",
          file,
          mimeType: videoMime,
          extension: getExtension(file.name) || "mp4",
        });
        continue;
      }

      if (file.size > MAX_DOCUMENT_FILE_BYTES) {
        rejected += 1;
        continue;
      }
      const validDocument = await validateDocumentFile(file);
      if (validDocument) {
        accepted.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: "document",
          file,
          mimeType: validDocument.mimeType,
          extension: validDocument.extension,
        });
        continue;
      }

      rejected += 1;
    }

    // O PFX leva a chave privada do certificado: quem recebe assina em nome da empresa
    if (accepted.some((item) => item.extension === "pfx")) {
      toast.warning(
        "Atenção: o arquivo PFX contém a chave privada do certificado digital. Envie só para quem deve ter acesso a ele e passe a senha por outro canal.",
      );
    }

    if (rejectedLargeVideos > 0) {
      toast.info("O vídeo deve ter no máximo 64 MB.");
    }

    if (rejected > 0) {
      const accepts = allowVideos
        ? "imagens JPG ou PNG, vídeos MP4 ou 3GP (até 64 MB) e documentos TXT, PDF, XML, OFX, CSV, PFX, DOC, DOCX, XLS, XLSX, PPT ou PPTX (até 100 MB)"
        : "imagens JPG ou PNG e documentos TXT, PDF, XML, OFX, CSV, PFX, DOC, DOCX, XLS, XLSX, PPT ou PPTX (até 100 MB)";
      toast.info(
        rejected === 1
          ? `Um arquivo foi ignorado. Aceitamos ${accepts}.`
          : `${rejected} arquivos foram ignorados. Aceitamos ${accepts}.`,
      );
    }

    if (accepted.length > 0) {
      setPendingAttachments((current) => [...current, ...accepted]);
      textareaRef.current?.focus();
    }
  };

  const removeAttachment = (id: string) => {
    setPendingAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  };

  // Envia os arquivos na ordem, com o texto digitado: no WhatsApp como
  // legenda do primeiro arquivo; nos outros canais, como mensagem depois
  const sendAttachments = async () => {
    if (disabled || sendingAttachments) return;
    const items = pendingRef.current;
    if (items.length === 0) return;

    const text = message.trim();
    setShowEmojis(false);
    setSendingAttachments({ done: 0, total: items.length });

    let sent = 0;
    try {
      for (const [index, item] of items.entries()) {
        const caption = captionsSupported && index === 0 ? text || undefined : undefined;
        const { publicUrl } = await uploadFileToSupabase(item.file, item.kind === "image" ? "image" : "document", {
          contentType: item.mimeType,
          extension: item.extension,
        });

        onSend(
          item.kind === "image"
            ? {
                type: "image",
                mediaUrl: publicUrl,
                mediaMimeType: item.mimeType,
                text: caption,
              }
            : {
                type: "document",
                mediaUrl: publicUrl,
                mediaMimeType: item.mimeType,
                filename: item.file.name,
                fileSize: item.file.size,
                text: caption,
              },
        );

        sent += 1;
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        setPendingAttachments((current) => current.filter((x) => x.id !== item.id));
        setSendingAttachments({ done: sent, total: items.length });

        // A legenda já foi com o primeiro arquivo
        if (caption) setMessage("");
      }

      if (text && !captionsSupported) {
        onSend(text);
      }
      if (text) setMessage("");
    } catch (err) {
      console.error("Erro ao enviar anexos:", err);
      toast.error(
        sent > 0
          ? "Alguns arquivos não foram enviados. Eles continuam anexados para tentar de novo."
          : "Não foi possível enviar os arquivos. Eles continuam anexados para tentar de novo.",
      );
    } finally {
      setSendingAttachments(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setShowAttachments(false);
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    await addFiles(files);
  };

  const handleAudioChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) {
      e.target.value = "";
      return;
    }

    const files = e.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];

    // Limite de áudio do WhatsApp
    if (file.size > MAX_AUDIO_FILE_BYTES) {
      toast.info("O áudio deve ter no máximo 16 MB.");
      e.target.value = "";
      return;
    }

    const validAudio = await validateAudioFile(file);

    if (!validAudio) {
      console.warn("Arquivo selecionado não é um áudio suportado");
      toast.info("Por enquanto só aceitamos áudios AAC, AMR, MP3, M4A ou OGG.");
      e.target.value = "";
      return;
    }

    try {
      const { publicUrl } = await uploadFileToSupabase(file, "audio", {
        contentType: validAudio.mimeType,
        extension: validAudio.extension,
      });

      onSend({
        type: "audio",
        mediaUrl: publicUrl,
        mediaMimeType: validAudio.mimeType,
      });
    } catch (err) {
      console.error("Erro ao enviar áudio:", err);
      toast.error("Não foi possível enviar o áudio.");
    } finally {
      e.target.value = "";
    }
  };

  // Arquivo do Banco de arquivos (biblioteca ou enviado antes): já está no
  // Storage, vai direto (sem upload). Vídeo vai como documento, igual aos
  // outros arquivos sem tipo próprio.
  const sendLibraryFile = (file: PickedFile) => {
    if (disabled) return;
    if (file.kind === "image") {
      onSend({ type: "image", mediaUrl: file.url, mediaMimeType: file.mimeType ?? undefined });
    } else if (file.kind === "audio") {
      onSend({ type: "audio", mediaUrl: file.url, mediaMimeType: file.mimeType ?? undefined });
    } else {
      onSend({
        type: "document",
        mediaUrl: file.url,
        mediaMimeType: file.mimeType ?? undefined,
        filename: file.filename,
        fileSize: file.fileSize ?? undefined,
      });
    }
  };

  // Produto do Catálogo: as fotos (já no Storage) com nome, preço e descrição,
  // igual ao que o bot e a IA mandam. A fila da conversa mantém a ordem.
  const sendProduct = (product: Product) => {
    if (disabled) return;
    for (const item of productMessages(product, { captionsSupported, photoUrl: productPhotoUrl, segment: catalogSegment })) {
      onSend(item);
    }
  };

  const handleDocumentChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    setShowAttachments(false);
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    await addFiles(files);
  };

  const formatRecordTime = (totalSeconds: number) => {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(
      2,
      "0",
    )}`;
  };

  const placeholderText = disabled
    ? disabledReason || "Você não tem permissão para responder esta conversa."
    : textOnly
      ? "Responder no chat da OLX (só texto)..."
      : "Digite uma mensagem...";

  return (
    <div
      className={`sticky bottom-0 shrink-0 border-t border-gray-200 bg-white p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] z-20 shadow-sm ${sm("sm:p-4")} ${
        isDraggingFiles ? "ring-2 ring-inset ring-[#0A84FF] bg-blue-50/60" : ""
      }`}
      // Arrastar arquivos para o campo também anexa
      onDragOver={(event) => {
        if (disabled || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsDraggingFiles(false);
        }
      }}
      onDrop={(event) => {
        if (disabled || !event.dataTransfer.files.length) return;
        event.preventDefault();
        setIsDraggingFiles(false);
        void addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <AttachmentTray
        items={pendingAttachments}
        onRemove={removeAttachment}
        sending={sendingAttachments}
        captionHint={
          captionsSupported
            ? "o texto digitado vai como legenda"
            : "o texto digitado vai em uma mensagem separada"
        }
      />

      {replyingTo && !disabled && (
        <div className="mb-2 flex items-start gap-2">
          <QuotedMessage
            preview={replyingTo}
            contactName={replyContactName}
            className="flex-1"
          />
          <CloseButton onClick={() => onCancelReply?.()} label="Cancelar resposta" />
        </div>
      )}

      {disabled && (
        <div className="mb-2 flex items-center gap-2 text-xs text-gray-500">
          <LockIcon className="w-4 h-4" />
          <span>
            {disabledReason || "Apenas o atendente responsável pode responder."}
          </span>
        </div>
      )}

      {false && isRecording && !disabled && (
        <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm text-gray-800">
          <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
          <span className="font-medium">Gravando...</span>
          <span className="text-gray-500">
            {formatRecordTime(recordSeconds)}
          </span>
          <span className="text-gray-400 text-xs">
            Toque no botão para concluir e enviar
          </span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={`relative flex items-end gap-1 ${sm("sm:items-stretch sm:gap-2")}`}
      >
        <div className={`flex shrink-0 gap-0.5 ${sm("sm:gap-2")}`}>
          {!textOnly && (
          <button
            type="button"
            onClick={handleAttachmentClick}
            disabled={disabled}
            aria-label="Anexar"
            className={`relative flex h-11 w-10 items-center justify-center rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50 disabled:hover:bg-transparent ${sm("sm:h-12 sm:w-12")}`}
          >
            <PaperclipIcon className="w-5 h-5 text-gray-500" />

            {showAttachments && !disabled && (
              <div
                ref={attachmentsRef}
                className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-lg border border-gray-200 bg-white shadow-lg overflow-hidden"
              >
                <button
                  type="button"
                  onMouseDown={openQuickMessagesPicker}
                  onClick={openQuickMessagesPicker}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <MessageSquareTextIcon className="w-4 h-4" />
                    Mensagens rápidas
                  </span>
                  <span className="text-xs text-gray-500">Abrir</span>
                </button>

                <button
                  type="button"
                  onClick={handleImageOption}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <ImageIcon className="w-4 h-4" />
                    {allowVideos ? "Fotos e vídeos" : "Imagens"}
                  </span>
                  <span className="text-xs text-gray-500">Selecionar</span>
                </button>

                <button
                  type="button"
                  onClick={handleAudioOption}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <MicIcon className="w-4 h-4" />
                    Áudio
                  </span>
                  <span className="text-xs text-gray-500">Selecionar</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (disabled) return;
                    setShowAttachments(false);
                    docInputRef.current?.click();
                  }}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <FileIcon className="w-4 h-4" />
                    Documentos
                  </span>
                  <span className="text-xs text-gray-500">Selecionar</span>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (disabled) return;
                    setShowAttachments(false);
                    setShowFileLibrary(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <FolderOpenIcon className="w-4 h-4" />
                    Banco de arquivos
                  </span>
                  <span className="text-xs text-gray-500">Abrir</span>
                </button>

                {catalogOn && hasProducts && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (disabled) return;
                    setShowAttachments(false);
                    setShowProducts(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <PackageIcon className="w-4 h-4" />
                    {productLabel}
                  </span>
                  <span className="text-xs text-gray-500">Catálogo</span>
                </button>
                )}

                {allowContacts && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (disabled) return;
                      setShowAttachments(false);
                      setShowContactModal(true);
                    }}
                    className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                  >
                    <span className="flex items-center gap-2 text-gray-800">
                      <ContactIcon className="w-4 h-4" />
                      Contato
                    </span>
                    <span className="text-xs text-gray-500">Selecionar</span>
                  </button>
                )}

                {allowStickers && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (disabled) return;
                      setShowAttachments(false);
                      setShowStickerPicker(true);
                    }}
                    className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                  >
                    <span className="flex items-center gap-2 text-gray-800">
                      <StickerIcon className="w-4 h-4" />
                      Figurinha
                    </span>
                    <span className="text-xs text-gray-500">Escolher</span>
                  </button>
                )}

                {allowLocation && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (disabled) return;
                      setShowAttachments(false);
                      setShowLocationModal(true);
                    }}
                    className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                  >
                    <span className="flex items-center gap-2 text-gray-800">
                      <MapPinIcon className="w-4 h-4" />
                      Localização
                    </span>
                    <span className="text-xs text-gray-500">Enviar</span>
                  </button>
                )}

                {/* Pix sai como texto: funciona em todos os canais */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (disabled) return;
                    setShowAttachments(false);
                    setShowPixModal(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-3 text-sm hover:bg-gray-100 transition-colors sm:py-2"
                >
                  <span className="flex items-center gap-2 text-gray-800">
                    <BanknoteIcon className="w-4 h-4" />
                    Pix
                  </span>
                  <span className="text-xs text-gray-500">Enviar</span>
                </button>
              </div>
            )}
          </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              setShowEmojis((v) => !v);
              setShowAttachments(false);
            }}
            aria-label="Emojis"
            className={`flex h-11 w-10 items-center justify-center rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-50 disabled:hover:bg-transparent ${sm("sm:h-12 sm:w-12")}`}
          >
            <SmileIcon className="w-5 h-5 text-gray-500" />
          </button>
        </div>

        {/* Corretor do Unxet: sublinhado e sugestões numa camada por cima */}
        <div className="relative min-w-0 flex-1">
          <textarea
            spellCheck={false}
            lang="pt-BR"
            autoCapitalize="sentences"
            autoCorrect="on"
            ref={textareaRef}
            // Colar uma imagem (Ctrl+V) anexa em vez de enviar
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.length === 0) return;
              event.preventDefault();
              void addFiles(files);
            }}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onFocus={(e) => {
              setInputFocused(true);
              setCaret(e.currentTarget.selectionStart ?? 0);
            }}
            onBlur={() => setInputFocused(false)}
            onKeyDown={handleKeyDown}
            aria-expanded={slashOpen}
            aria-autocomplete="list"
            placeholder={placeholderText}
            rows={1}
            disabled={disabled}
            className={`block min-h-11 w-full rounded-lg border border-gray-200 px-3 py-2.5 resize-none ${sm("sm:min-h-12 sm:px-4 sm:py-3")} max-h-40 overflow-y-hidden focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[#0A84FF] disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400`}
          />
          <SpellcheckLayer textareaRef={textareaRef} value={message} disabled={disabled} />
        </div>

        {isRecording && !disabled && (
          <button
            type="button"
            onClick={cancelRecording}
            aria-label="Cancelar gravação"
            title="Cancelar gravação (Esc)"
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-red-200 text-red-600 transition-colors hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-500 ${sm("sm:h-12 sm:w-12")}`}
          >
            <Trash2Icon className="h-4 w-4" />
          </button>
        )}

        <Button
          type="button"
          variant="primary"
          aria-label={
            message.trim() || isRecording || hasAttachments || textOnly
              ? "Enviar"
              : "Gravar áudio"
          }
          className={`flex h-11 min-w-11 shrink-0 items-center justify-center !px-0 ${sm("sm:h-12 sm:w-auto sm:min-h-12 sm:!px-4")} ${
            isRecording ? "bg-red-500 hover:bg-red-600 focus:ring-red-500" : ""
          }`}
          disabled={disabled || isSendingAudio || Boolean(sendingAttachments)}
          onClick={handlePrimaryClick}
        >
          {disabled ? (
            <LockIcon className="w-4 h-4" />
          ) : message.trim() || isRecording || hasAttachments || textOnly ? (
            <SendIcon className="w-4 h-4" />
          ) : (
            <MicIcon className="w-4 h-4" />
          )}
        </Button>

        {slashOpen && (
          <QuickMessageSlashMenu
            items={slashMatches}
            loading={quickMessagesLoading}
            activeIndex={slashIndex}
            onHover={setSlashIndex}
            onSelect={applySlashQuickMessage}
          />
        )}

        <EmojiPicker
          open={showEmojis && !disabled}
          disabled={disabled}
          pickerRef={pickerRef}
          onPick={handleEmojiClick}
          compact={compact}
        />
      </form>

      <input
        style={{ display: "none" }}
        ref={fileInputRef}
        type="file"
        accept={
          allowVideos
            ? "image/jpeg,image/png,video/mp4,video/3gpp,.mp4,.m4v,.3gp"
            : "image/jpeg,image/png"
        }
        multiple
        className="invisible"
        onChange={handleFileChange}
      />

      <input
        style={{ display: "none" }}
        ref={audioInputRef}
        type="file"
        accept=".aac,.amr,.mp3,.m4a,.ogg,audio/aac,audio/amr,audio/mpeg,audio/mp4,audio/ogg"
        className="invisible"
        onChange={handleAudioChange}
      />

      <input
        style={{ display: "none" }}
        ref={docInputRef}
        multiple
        type="file"
        accept=".txt,.pdf,.xml,.ofx,.csv,.pfx,.doc,.docx,.xls,.xlsx,.ppt,.pptx,text/plain,application/pdf,text/xml,application/xml,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
        className="invisible"
        onChange={handleDocumentChange}
      />

      <QuickMessagesPicker
        open={showQuickMessages && !disabled}
        loading={quickMessagesLoading}
        quickMessages={quickMessages}
        onClose={() => setShowQuickMessages(false)}
        contentRef={quickMessagesRef}
        onSelect={(selectedMessage) => {
          setMessage(selectedMessage);
        }}
      />

      <FileLibraryPicker
        open={showFileLibrary && !disabled}
        clinicId={clinicId}
        onClose={() => setShowFileLibrary(false)}
        onSelect={sendLibraryFile}
      />

      <ProductPicker
        open={showProducts && !disabled && catalogOn}
        clinicId={clinicId}
        onClose={() => setShowProducts(false)}
        onSelect={sendProduct}
      />

      {allowContacts && (
        <ShareContactModal
          open={showContactModal && !disabled}
          clinicId={clinicId}
          onClose={() => setShowContactModal(false)}
          onConfirm={(contact) => {
            setShowContactModal(false);
            onSend({ type: "contact", contact });
          }}
        />
      )}

      {allowStickers && (
        <StickerPicker
          open={showStickerPicker && !disabled}
          clinicId={clinicId}
          onClose={() => setShowStickerPicker(false)}
          onSelect={(stickerUrl) => {
            setShowStickerPicker(false);
            onSend({ type: "sticker", mediaUrl: stickerUrl, mediaMimeType: "image/webp" });
          }}
        />
      )}

      {allowLocation && (
        <ShareLocationModal
          open={showLocationModal && !disabled}
          clinicId={clinicId}
          onClose={() => setShowLocationModal(false)}
          onConfirm={(location) => {
            setShowLocationModal(false);
            onSend({ type: "location", location });
          }}
        />
      )}

      <SharePixModal
        open={showPixModal && !disabled}
        onClose={() => setShowPixModal(false)}
        onConfirm={(text) => {
          setShowPixModal(false);
          onSend({ type: "text", text });
        }}
      />
    </div>
  );
};
