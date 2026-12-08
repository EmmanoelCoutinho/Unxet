// Logo da empresa: bucket público company-logos (migration 20261226000000).
// Caminho <empresa>/logo-<data>.<ext>; clinics.logo_path guarda o caminho e só
// muda por clinic_set_logo (admin). O front reduz a imagem antes de enviar.
import { supabase } from "./supabaseClient";

export const COMPANY_LOGO_BUCKET = "company-logos";
/** Lado maior da logo guardada (o topo mostra 28 px; sobra para PDF e site). */
export const COMPANY_LOGO_MAX_DIMENSION = 512;
/** Arquivo escolhido pelo usuário, antes de reduzir. */
export const COMPANY_LOGO_MAX_SOURCE_BYTES = 10 * 1024 * 1024;
/** Limite do bucket. */
export const COMPANY_LOGO_MAX_BYTES = 1024 * 1024;

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const COMPANY_LOGO_ACCEPT = ACCEPTED_TYPES.join(",");

/** Motivo para recusar o arquivo escolhido, ou null se dá para usar. */
export const companyLogoSourceError = (file: Pick<File, "type" | "size">): string | null => {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(file.type)) {
    return "Use uma imagem PNG, JPG ou WebP.";
  }
  if (file.size > COMPANY_LOGO_MAX_SOURCE_BYTES) {
    return "A imagem pode ter no máximo 10 MB.";
  }
  return null;
};

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export const companyLogoPath = (clinicId: string, mimeType: string, now = Date.now()) =>
  `${clinicId}/logo-${now}.${EXTENSIONS[mimeType] ?? "png"}`;

/** Link público da logo (ou null sem logo). */
export const companyLogoUrl = (logoPath: string | null | undefined): string | null => {
  if (!logoPath) return null;
  return supabase.storage.from(COMPANY_LOGO_BUCKET).getPublicUrl(logoPath).data.publicUrl;
};

/** Tamanho final mantendo a proporção, sem aumentar imagem pequena. */
export const fitWithin = (width: number, height: number, max = COMPANY_LOGO_MAX_DIMENSION) => {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

const loadImage = (file: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível abrir a imagem."));
    };
    image.src = url;
  });

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Redesenha a imagem no máximo em 512 px. PNG mantém a transparência; se
 * passar do limite do bucket, tenta WebP. Redesenhar também descarta
 * metadados e qualquer conteúdo que não seja a imagem.
 */
export const prepareCompanyLogo = async (file: File): Promise<File> => {
  const image = await loadImage(file);
  const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Seu navegador não conseguiu preparar a imagem.");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);

  let blob = await toBlob(canvas, "image/png");
  if (!blob || blob.size > COMPANY_LOGO_MAX_BYTES) {
    blob = await toBlob(canvas, "image/webp", 0.9);
  }
  if (!blob || blob.size > COMPANY_LOGO_MAX_BYTES) {
    throw new Error("A imagem ficou grande demais. Tente uma logo mais simples.");
  }
  const type = blob.type || "image/png";
  return new File([blob], `logo.${EXTENSIONS[type] ?? "png"}`, { type });
};

const errorMessage = (error: unknown, fallback: string) =>
  error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message
    : fallback;

/** Envia a logo nova, grava na empresa e apaga a anterior. Devolve o caminho. */
export const uploadCompanyLogo = async (
  clinicId: string,
  source: File,
  previousPath?: string | null,
): Promise<string> => {
  const file = await prepareCompanyLogo(source);
  const path = companyLogoPath(clinicId, file.type);
  const bucket = supabase.storage.from(COMPANY_LOGO_BUCKET);

  const { error: uploadError } = await bucket.upload(path, file, {
    cacheControl: "31536000",
    upsert: false,
  });
  if (uploadError) throw new Error(errorMessage(uploadError, "Não foi possível enviar a logo."));

  const { error } = await supabase.rpc("clinic_set_logo", {
    p_clinic_id: clinicId,
    p_logo_path: path,
  });
  if (error) {
    await bucket.remove([path]);
    throw new Error(errorMessage(error, "Não foi possível salvar a logo."));
  }

  // Arquivo antigo: se falhar, só sobra um arquivo sem uso
  if (previousPath && previousPath !== path) await bucket.remove([previousPath]);
  return path;
};

export const removeCompanyLogo = async (clinicId: string, previousPath?: string | null) => {
  const { error } = await supabase.rpc("clinic_set_logo", {
    p_clinic_id: clinicId,
    p_logo_path: null,
  });
  if (error) throw new Error(errorMessage(error, "Não foi possível remover a logo."));
  if (previousPath) await supabase.storage.from(COMPANY_LOGO_BUCKET).remove([previousPath]);
};
