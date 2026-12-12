import type { PhotoDraft } from "./utils/catalog";

export type Product = {
  id: string;
  /** Número do produto na empresa ("Cód. 12"), fixo depois de criado. */
  code: number;
  name: string;
  /** null = "Sob consulta" */
  price: number | null;
  description: string | null;
  active: boolean;
  /** Caminhos no bucket whatsapp-media, a capa primeiro. */
  photos: string[];
  /** Campos do segmento da empresa (quartos, ano, tamanhos...). */
  attributes: Record<string, unknown>;
};

export type ProductInput = Omit<Product, "id" | "code" | "photos"> & { photos: PhotoDraft[] };

export type ProductStatusFilter = "all" | "active" | "inactive";
