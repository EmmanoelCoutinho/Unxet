import React, { useEffect, useState } from "react";
import { ImageIcon, InstagramIcon, PackageIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../components/ui/Button";
import { useConfirm } from "../components/ui/ConfirmDialog";
import PreTitleIcon from "../components/ui/PreTitleIcon";
import { SecureImage } from "../components/ui/SecureImage";
import { useClinic } from "../contexts/ClinicContext";
import { catalogErrorMessage, productPhotoUrl } from "../modules/catalog/api/catalog";
import { ProductModal } from "../modules/catalog/components/ProductModal";
import { InstagramPostModal } from "../modules/catalog/components/InstagramPostModal";
import { useCatalogActions, useProducts } from "../modules/catalog/hooks/useCatalog";
import type { Product, ProductStatusFilter } from "../modules/catalog/types";
import { priceLabel } from "../modules/catalog/utils/catalog";
import { attributeSummary, normalizeSegment, segmentInfo } from "../../supabase/functions/_shared/catalogSegments.ts";
import { INSTAGRAM_POSTS_ENABLED } from "../lib/instagramFlag";
import { fetchOlxListings, OLX_STATUS_LABEL, type OlxListing } from "../modules/olx/api/olx";
import { OlxAdModal } from "../modules/olx/components/OlxAdModal";
import { OlxLogo } from "../modules/olx/components/OlxLogo";

// Selo da OLX no card: só o que interessa ver sem abrir
const OLX_BADGE: Partial<Record<OlxListing["status"], string>> = {
  sending: "bg-amber-500",
  published: "bg-emerald-600",
  refused: "bg-red-600",
  error: "bg-red-600",
  removing: "bg-slate-600",
};

const noPhoto = (
  <div className="flex h-full w-full items-center justify-center text-slate-300">
    <ImageIcon className="h-10 w-10" aria-hidden />
  </div>
);

const ProductCard: React.FC<{
  product: Product;
  segment: unknown;
  canManage: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onInstagram: () => void;
  /** undefined = empresa sem OLX (outro segmento ou sem Catálogo) */
  olx?: { listing: OlxListing | null; onOpen: () => void };
}> = ({ product, segment, canManage, onEdit, onDelete, onInstagram, olx }) => (
  <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white">
    <div className="relative aspect-square bg-slate-100">
      {product.photos[0] ? (
        <SecureImage
          src={productPhotoUrl(product.photos[0])}
          alt={product.name}
          loading="lazy"
          className={`absolute inset-0 h-full w-full object-cover ${product.active ? "" : "opacity-50"}`}
          fallback={noPhoto}
        />
      ) : (
        noPhoto
      )}
      {!product.active && (
        <span className="absolute left-2 top-2 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-white">
          Inativo
        </span>
      )}
      {product.photos.length > 1 && (
        <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 px-2 py-0.5 text-[11px] font-medium text-white">
          {product.photos.length} fotos
        </span>
      )}
      {olx?.listing && OLX_BADGE[olx.listing.status] && (
        <span
          className={`absolute right-2 top-2 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${OLX_BADGE[olx.listing.status]}`}
          title={OLX_STATUS_LABEL[olx.listing.status]}
        >
          OLX
        </span>
      )}
    </div>
    <div className="flex flex-1 flex-col gap-1 p-3">
      <h2 className="line-clamp-2 break-words text-sm font-semibold text-slate-900">{product.name}</h2>
      <p className="text-sm font-medium text-blue-700">{priceLabel(product, segment)}</p>
      {attributeSummary(segment, product.attributes) && (
        <p className="line-clamp-2 text-xs font-medium text-slate-600">{attributeSummary(segment, product.attributes)}</p>
      )}
      {product.description && (
        <p className="line-clamp-2 break-words text-xs text-slate-500">{product.description}</p>
      )}
      {canManage && (
        <div className="mt-auto flex items-center justify-end gap-1 pt-2">
          {INSTAGRAM_POSTS_ENABLED && (
            <span className="mr-auto text-[11px] font-medium text-slate-400">Cód. {product.code}</span>
          )}
          {INSTAGRAM_POSTS_ENABLED && product.photos.length > 0 && (
            <button
              type="button"
              onClick={onInstagram}
              aria-label={`Post do Instagram de ${product.name}`}
              title="Post do Instagram"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-pink-50 hover:text-pink-600"
            >
              <InstagramIcon className="h-4 w-4" />
            </button>
          )}
          {olx && (
            <button
              type="button"
              onClick={olx.onOpen}
              aria-label={`Anúncio na OLX de ${product.name}`}
              title={olx.listing ? OLX_STATUS_LABEL[olx.listing.status] : "Anunciar na OLX"}
              className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-violet-50"
            >
              <OlxLogo className="h-3.5 w-auto" title="OLX" />
            </button>
          )}
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Editar ${product.name}`}
            title="Editar"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <PencilIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Excluir ${product.name}`}
            title="Excluir"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
          >
            <Trash2Icon className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  </article>
);

const CatalogPage: React.FC = () => {
  const { clinicId, can, clinic, hasFeature } = useClinic();
  const segment = clinic?.segment;
  const info = segmentInfo(segment);
  const noun = info.plural.toLowerCase();
  const confirm = useConfirm();
  const canManage = can("catalog.manage");

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState<ProductStatusFilter>("all");
  const [editing, setEditing] = useState<{ product: Product | null } | null>(null);
  const [posting, setPosting] = useState<Product | null>(null);
  const [olxProduct, setOlxProduct] = useState<Product | null>(null);
  const [olxListings, setOlxListings] = useState<Map<string, OlxListing>>(new Map());
  const olxEnabled = canManage && hasFeature("catalog") && normalizeSegment(segment) === "real_estate";

  useEffect(() => {
    if (!olxEnabled || !clinicId) return;
    let alive = true;
    // Sem a situação da OLX o catálogo funciona igual: falha fica em silêncio
    fetchOlxListings(clinicId)
      .then((map) => alive && setOlxListings(map))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [olxEnabled, clinicId]);

  const updateOlxListing = (productId: string, listing: OlxListing | null) =>
    setOlxListings((prev) => {
      const next = new Map(prev);
      if (listing) next.set(productId, listing);
      else next.delete(productId);
      return next;
    });

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { products, total, loading, error, retry, hasMore, loadMore, loadingMore } = useProducts(
    clinicId,
    debounced,
    status,
  );
  const { remove } = useCatalogActions(clinicId);
  const filtering = Boolean(debounced) || status !== "all";

  const handleDelete = async (product: Product) => {
    const ok = await confirm({
      title: `Excluir ${info.singular}?`,
      description: `"${product.name}" sai do catálogo. As fotos já enviadas continuam nas conversas. Para só parar de mostrar, edite e desligue "Ativo no catálogo".`,
      confirmLabel: "Excluir",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await remove(product.id);
      toast.success("Excluído do catálogo.");
    } catch (err) {
      toast.error(catalogErrorMessage(err, "Não foi possível excluir o produto."));
    }
  };

  const newButton = (
    <Button type="button" onClick={() => setEditing({ product: null })} className="rounded-full">
      <span className="flex items-center gap-2">
        <PlusIcon className="h-4 w-4" />
        Novo {info.singular}
      </span>
    </Button>
  );

  const renderList = () => {
    if (loading) {
      return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-label="Carregando">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      );
    }
    if (error) {
      return (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm text-slate-600">Não foi possível carregar o catálogo.</p>
          <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => void retry()}>
            Tentar de novo
          </Button>
        </div>
      );
    }
    if (products.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <PackageIcon className="mx-auto h-9 w-9 text-slate-300" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-slate-800">
            {filtering ? `Nenhum ${info.singular} encontrado` : "Seu catálogo está vazio"}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {filtering
              ? "Tente outra palavra ou mude o filtro."
              : `Cadastre os ${noun} com fotos e preço para o bot e a IA mostrarem aos clientes.`}
          </p>
          {!filtering && canManage && <div className="mt-4 flex justify-center">{newButton}</div>}
        </div>
      );
    }
    return (
      <>
        <p className="mb-3 text-xs text-slate-500">{total === 1 ? `1 ${info.singular}` : `${total} ${noun}`}</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {products.map((product) => (
            <ProductCard
              key={product.id}
              segment={segment}
              product={product}
              canManage={canManage}
              onEdit={() => setEditing({ product })}
              onDelete={() => void handleDelete(product)}
              onInstagram={() => setPosting(product)}
              olx={
                olxEnabled
                  ? { listing: olxListings.get(product.id) ?? null, onOpen: () => setOlxProduct(product) }
                  : undefined
              }
            />
          ))}
        </div>
        {hasMore && (
          <div className="mt-5 flex justify-center">
            <Button type="button" variant="secondary" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? "Carregando..." : "Carregar mais"}
            </Button>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="flex h-full flex-col bg-slate-50">
      <div className="border-b bg-white px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <PreTitleIcon icon={PackageIcon} />
            <div>
              <h1 className="text-2xl font-semibold text-gray-900">{info.menu}</h1>
              <p className="mt-1 text-sm text-gray-500">
                {info.plural} que o bot e a IA mostram aos clientes, com fotos e preço.
              </p>
            </div>
          </div>
          {canManage && newButton}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
        <div className="mb-4 flex flex-wrap gap-2">
          <div className="relative min-w-[200px] flex-1">
            <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por nome ou descrição"
              aria-label="Buscar produtos"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
            />
          </div>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as ProductStatusFilter)}
            aria-label="Situação"
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
          >
            <option value="all">Todos</option>
            <option value="active">Ativos</option>
            <option value="inactive">Inativos</option>
          </select>
        </div>
        {renderList()}
      </div>

      {editing && (
        <ProductModal
          key={editing.product?.id ?? "new"}
          clinicId={clinicId}
          product={editing.product}
          onClose={() => setEditing(null)}
        />
      )}
      {INSTAGRAM_POSTS_ENABLED && posting && clinicId && (
        <InstagramPostModal key={posting.id} clinicId={clinicId} product={posting} onClose={() => setPosting(null)} />
      )}
      {olxEnabled && olxProduct && clinicId && (
        <OlxAdModal
          key={olxProduct.id}
          clinicId={clinicId}
          product={olxProduct}
          listing={olxListings.get(olxProduct.id) ?? null}
          onClose={() => setOlxProduct(null)}
          onChange={(listing) => updateOlxListing(olxProduct.id, listing)}
        />
      )}
    </div>
  );
};

export default CatalogPage;
