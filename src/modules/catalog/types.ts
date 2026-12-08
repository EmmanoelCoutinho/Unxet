import type { PhotoDraft } from "./utils/catalog";

export type Product = {
  id: string;
  name: string;
  /** null = "Sob consulta" */
  price: number | null;
  description: string | null;
  active: boolean;
  /** Caminhos no bucket whatsapp-media, a capa primeiro. */
  photos: string[];
};

export type ProductInput = Omit<Product, "id" | "photos"> & { photos: PhotoDraft[] };

export type ProductStatusFilter = "all" | "active" | "inactive";
