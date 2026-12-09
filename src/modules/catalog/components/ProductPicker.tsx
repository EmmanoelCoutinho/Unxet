import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ImageIcon, PackageIcon, SearchIcon } from "lucide-react";
import { CloseButton } from "../../../components/ui/CloseButton";
import { SecureImage } from "../../../components/ui/SecureImage";
import { productPhotoUrl } from "../api/catalog";
import { useProducts } from "../hooks/useCatalog";
import type { Product } from "../types";
import { priceLabel } from "../utils/catalog";
import { useClinic } from "../../../contexts/ClinicContext";
import { segmentInfo } from "../../../../supabase/functions/_shared/catalogSegments.ts";

const thumbFallback = (
  <div className="flex h-full w-full items-center justify-center text-slate-300">
    <ImageIcon className="h-5 w-5" aria-hidden />
  </div>
);

/** Escolhe um produto ativo do Catálogo para mandar na conversa. */
export const ProductPicker: React.FC<{
  open: boolean;
  clinicId: string | null | undefined;
  onClose: () => void;
  onSelect: (product: Product) => void;
}> = ({ open, clinicId, onClose, onSelect }) => {
  const { clinic } = useClinic();
  const info = segmentInfo(clinic?.segment);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    if (open) {
      setSearch("");
      setDebounced("");
    }
  }, [open]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { products, loading, error, retry, hasMore, loadMore, loadingMore } = useProducts(
    open ? (clinicId ?? null) : null,
    debounced,
    "active",
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const pick = (product: Product) => {
    onSelect(product);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Enviar ${info.singular}`}
        className="absolute left-1/2 top-1/2 flex max-h-[90dvh] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Enviar {info.singular}</h3>
            <p className="mt-1 text-sm text-slate-500">
              O cliente recebe as fotos, com o nome, o preço e a descrição na primeira.
            </p>
          </div>
          <CloseButton onClick={onClose} />
        </div>

        <div className="border-b border-slate-100 px-4 py-3">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              autoFocus
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar produto"
              aria-label="Buscar produto"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            />
          </div>
        </div>

        <div className="min-h-0 max-h-[360px] flex-1 overflow-y-auto px-3 py-3">
          {error ? (
            <div className="px-4 py-8 text-center">
              <p className="text-sm text-slate-600">Não foi possível carregar o catálogo.</p>
              <button type="button" onClick={() => void retry()} className="mt-2 text-sm font-medium text-blue-600">
                Tentar novamente
              </button>
            </div>
          ) : loading ? (
            <div className="space-y-2 p-1">
              {[1, 2, 3].map((item) => (
                <div key={item} className="h-14 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : products.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100">
                <PackageIcon className="h-6 w-6 text-slate-500" />
              </div>
              <p className="mt-4 text-sm font-medium text-slate-800">
                {debounced ? "Nenhum produto encontrado" : "Nenhum produto ativo no catálogo"}
              </p>
              {!debounced && (
                <p className="mt-1 text-sm text-slate-500">
                  Cadastre os produtos na tela{" "}
                  <Link to="/inbox/catalog" onClick={onClose} className="font-medium text-blue-600 hover:underline">
                    Catálogo
                  </Link>
                  .
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              {products.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => pick(product)}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-blue-50"
                >
                  <span className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100">
                    {product.photos[0] ? (
                      <SecureImage
                        src={productPhotoUrl(product.photos[0])}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                        fallback={thumbFallback}
                      />
                    ) : (
                      thumbFallback
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-800">{product.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {priceLabel(product, clinic?.segment)} ·{" "}
                      {product.photos.length === 0
                        ? "sem foto"
                        : product.photos.length === 1
                          ? "1 foto"
                          : `${product.photos.length} fotos`}
                    </span>
                  </span>
                </button>
              ))}
              {hasMore && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                  className="w-full rounded-xl py-2 text-sm font-medium text-blue-600 hover:bg-blue-50 disabled:opacity-50"
                >
                  {loadingMore ? "Carregando..." : "Carregar mais"}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
