// Fotos do Post do Instagram: "Ajustar ao Instagram" deixa cada foto em 4:5
// (1080x1350) sem cortar, com fundo da própria foto desfocado.

export const INSTAGRAM_FRAME = { width: 1080, height: 1350 } as const;

type Rect = { x: number; y: number; width: number; height: number };

const fit = (width: number, height: number, mode: "contain" | "cover"): Rect => {
  const { width: W, height: H } = INSTAGRAM_FRAME;
  if (!(width > 0) || !(height > 0)) return { x: 0, y: 0, width: W, height: H };
  const scale = mode === "contain" ? Math.min(W / width, H / height) : Math.max(W / width, H / height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  return { x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), width: w, height: h };
};

/** Onde a foto inteira fica dentro do quadro. */
export const containRect = (width: number, height: number) => fit(width, height, "contain");
/** Fundo: a foto cobrindo o quadro todo (as sobras ficam de fora). */
export const coverRect = (width: number, height: number) => fit(width, height, "cover");

export const instagramPhotoName = (code: number, index: number) =>
  `cod-${code}-foto-${String(index + 1).padStart(2, "0")}.jpg`;

const loadImage = (blob: Blob) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível abrir uma das fotos."));
    };
    image.src = url;
  });

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Seu navegador não conseguiu preparar as fotos.");
  return { canvas, context };
};

const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Não foi possível preparar a foto."))), "image/jpeg", 0.9),
  );

/**
 * Foto pronta para o Instagram, sempre em JPEG. Com fitFrame, 1080x1350 com
 * fundo desfocado; sem, a foto como está (reduzida se passar de 1440 px).
 */
export const renderInstagramPhoto = async (source: Blob, fitFrame: boolean): Promise<Blob> => {
  const image = await loadImage(source);
  const iw = image.naturalWidth;
  const ih = image.naturalHeight;

  if (!fitFrame) {
    const scale = Math.min(1, 1440 / Math.max(iw, ih, 1));
    const { canvas, context } = canvasOf(Math.max(1, Math.round(iw * scale)), Math.max(1, Math.round(ih * scale)));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return toJpeg(canvas);
  }

  const { width: W, height: H } = INSTAGRAM_FRAME;
  const { canvas, context } = canvasOf(W, H);

  // Desfoque que funciona em qualquer navegador: reduz muito e amplia de volta
  const cover = coverRect(iw, ih);
  const small = canvasOf(27, 34);
  small.context.drawImage(image, cover.x / 40, cover.y / 40, cover.width / 40, cover.height / 40);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(small.canvas, 0, 0, W, H);
  context.fillStyle = "rgba(0, 0, 0, 0.25)";
  context.fillRect(0, 0, W, H);

  const rect = containRect(iw, ih);
  context.drawImage(image, rect.x, rect.y, rect.width, rect.height);
  return toJpeg(canvas);
};
