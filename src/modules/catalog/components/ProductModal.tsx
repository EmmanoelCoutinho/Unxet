import React, { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, ImagePlusIcon, StarIcon, XIcon } from "lucide-react";
import { toast } from "react-toastify";
import { Button } from "../../../components/ui/Button";
import { SecureImage } from "../../../components/ui/SecureImage";
import { Toggle } from "../../../components/ui/Toggle";
import { AgendaModal, FIELD_CLASS, LABEL_CLASS } from "../../agenda/components/AgendaModal";
import { catalogErrorMessage, productPhotoUrl } from "../api/catalog";
import { useCatalogActions } from "../hooks/useCatalog";
import { useClinic } from "../../../contexts/ClinicContext";
import { normalizeAttributes, rejectedAttributeFields, segmentFields, segmentInfo } from "../../../../supabase/functions/_shared/catalogSegments.ts";
import { ProductAttributesFields } from "./ProductAttributesFields";
import type { Product } from "../types";
import {
  DESCRIPTION_MAX,
  MAX_PHOTOS,
  NAME_MAX,
  PHOTO_ACCEPT,
  addPhotos,
  attributesToForm,
  maskPriceInput,
  movePhoto,
  validateProduct,
  type PhotoDraft,
} from "../utils/catalog";

const photoButton =
  "flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-slate-700 shadow-sm hover:bg-white disabled:opacity-40";

export const ProductModal: React.FC<{
  clinicId: string | null;
  product: Product | null;
  onClose: () => void;
}> = ({ clinicId, product, onClose }) => {
  const actions = useCatalogActions(clinicId);
  const { clinic } = useClinic();
  const segment = clinic?.segment;
  const info = segmentInfo(segment);
  const Noun = info.singular.charAt(0).toUpperCase() + info.singular.slice(1);
  const [name, setName] = useState(product?.name ?? "");
  const [price, setPrice] = useState(maskPriceInput(product?.price?.toFixed(2) ?? ""));
  const [description, setDescription] = useState(product?.description ?? "");
  const [active, setActive] = useState(product?.active ?? true);
  const [attributes, setAttributes] = useState<Record<string, unknown>>(() =>
    attributesToForm(segment, product?.attributes ?? {}),
  );
  const [photos, setPhotos] = useState<PhotoDraft[]>(() =>
    (product?.photos ?? []).map((path) => ({ key: path, path, file: null, previewUrl: null })),
  );
  const fileInput = useRef<HTMLInputElement>(null);

  // Prévias locais ocupam memória até serem liberadas
  const previews = useRef<string[]>([]);
  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const handleFiles = (files: File[]) => {
    const result = addPhotos(photos, files, (file) => {
      const previewUrl = URL.createObjectURL(file);
      previews.current.push(previewUrl);
      return { key: previewUrl, path: null, file, previewUrl };
    });
    setPhotos(result.photos);
    result.errors.forEach((error) => toast.error(error));
  };

  const close = () => {
    if (!actions.saving) onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (actions.saving) return;
    // Com o formulário rolado até o Salvar, o aviso sozinho não mostra onde
    // está o problema: leva o cursor até o campo
    const focusField = (id: string) => {
      const field = document.getElementById(id);
      field?.scrollIntoView({ block: "center", behavior: "smooth" });
      field?.focus({ preventScroll: true });
    };
    const result = validateProduct({ name, price, description }, info.singular);
    if (!result.ok) {
      if (result.field) focusField(`product-${result.field}`);
      return toast.error(result.error, { toastId: "product-invalid" });
    }
    const rejected = rejectedAttributeFields(segment, attributes);
    if (rejected.length > 0) {
      const [first] = rejected;
      focusField(`attr-${first.key}`);
      return toast.error(`${first.label}: ${first.hint}. Corrija ou apague o campo.`, { toastId: "product-invalid" });
    }
    try {
      await actions.save({
        id: product?.id ?? null,
        input: {
          ...result.value,
          active,
          photos,
          // Campos de outro segmento (a empresa trocou) continuam guardados
          attributes: normalizeAttributes(segment, attributes, { keepOtherSegments: true }),
        },
        onUploaded: (key, path) =>
          setPhotos((list) => list.map((photo) => (photo.key === key ? { ...photo, path } : photo))),
      });
      toast.success(`${Noun} ${product ? "atualizado" : "cadastrado"}.`);
      onClose();
    } catch (err) {
      toast.error(catalogErrorMessage(err, `Não foi possível salvar o ${info.singular}.`));
    }
  };

  return (
    <AgendaModal
      title={product ? `Editar ${info.singular}` : `Novo ${info.singular}`}
      subtitle="O que o bot e a IA mostram ao cliente."
      onClose={close}
      width="max-w-2xl"
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
          <div>
            <label htmlFor="product-name" className={LABEL_CLASS}>
              Nome
            </label>
            <input
              id="product-name"
              type="text"
              autoFocus
              maxLength={NAME_MAX}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={
                segment === "real_estate"
                  ? "Ex.: Apartamento 2 quartos no Centro"
                  : segment === "vehicles"
                    ? "Ex.: Fiat Argo Drive 1.0 2021"
                    : "Ex.: Camiseta de algodão"
              }
              className={`${FIELD_CLASS} mt-1`}
            />
          </div>
          <div>
            <label htmlFor="product-price" className={LABEL_CLASS}>
              Preço <span className="font-normal text-slate-400">(opcional)</span>
            </label>
            <input
              id="product-price"
              type="text"
              inputMode="numeric"
              value={price}
              onChange={(event) => setPrice(maskPriceInput(event.target.value))}
              placeholder="Sob consulta"
              className={`${FIELD_CLASS} mt-1`}
            />
          </div>
        </div>

        <div>
          <label htmlFor="product-description" className={LABEL_CLASS}>
            Descrição <span className="font-normal text-slate-400">(opcional)</span>
          </label>
          <textarea
            spellCheck
            lang="pt-BR"
            id="product-description"
            rows={3}
            maxLength={DESCRIPTION_MAX}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={
              segment === "real_estate"
                ? "Ex.: Reformado, sol da manhã, perto do metrô. Aceita financiamento."
                : segment === "vehicles"
                  ? "Ex.: Único dono, revisões na concessionária, IPVA pago."
                  : "Ex.: 100% algodão. Tamanhos P ao GG, nas cores azul e preta."
            }
            className={`${FIELD_CLASS} mt-1 resize-y`}
          />
          <p className="mt-1 text-right text-xs text-slate-400">
            {description.length}/{DESCRIPTION_MAX}
          </p>
        </div>

        {segmentFields(segment).length > 0 && (
          <div className="rounded-xl border border-slate-200 p-3 sm:p-4">
            <p className="mb-3 text-sm font-semibold text-slate-800">Dados do {info.singular}</p>
            <ProductAttributesFields
              segment={segment}
              values={attributes}
              disabled={actions.saving}
              onChange={(key, value) => setAttributes((prev) => ({ ...prev, [key]: value }))}
            />
          </div>
        )}

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <span className={LABEL_CLASS}>Fotos</span>
            <span className="text-xs text-slate-500">
              {photos.length} de {MAX_PHOTOS}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            JPG ou PNG de até 5 MB. A primeira é a capa e vai com o nome, o preço e a descrição.
          </p>
          <div
            className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (!actions.saving) handleFiles(Array.from(event.dataTransfer.files));
            }}
          >
            {photos.map((photo, index) => (
              <div
                key={photo.key}
                className="relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
              >
                {photo.previewUrl ? (
                  <img src={photo.previewUrl} alt={`Foto ${index + 1}`} className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <SecureImage
                    src={productPhotoUrl(photo.path!)}
                    alt={`Foto ${index + 1}`}
                    className="absolute inset-0 h-full w-full object-cover"
                    fallback={<div className="h-full w-full bg-slate-100" />}
                  />
                )}
                {index === 0 ? (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                    Capa
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={actions.saving}
                    onClick={() => setPhotos((list) => movePhoto(list, index, 0))}
                    aria-label={`Usar a foto ${index + 1} como capa`}
                    title="Usar como capa"
                    className={`${photoButton} absolute left-1.5 top-1.5`}
                  >
                    <StarIcon className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={actions.saving}
                  onClick={() => setPhotos((list) => list.filter((p) => p.key !== photo.key))}
                  aria-label={`Remover a foto ${index + 1}`}
                  title="Remover"
                  className={`${photoButton} absolute right-1.5 top-1.5`}
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
                <div className="absolute inset-x-1.5 bottom-1.5 flex justify-between">
                  <button
                    type="button"
                    disabled={actions.saving || index === 0}
                    onClick={() => setPhotos((list) => movePhoto(list, index, index - 1))}
                    aria-label={`Mover a foto ${index + 1} para a esquerda`}
                    className={photoButton}
                  >
                    <ChevronLeftIcon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={actions.saving || index === photos.length - 1}
                    onClick={() => setPhotos((list) => movePhoto(list, index, index + 1))}
                    aria-label={`Mover a foto ${index + 1} para a direita`}
                    className={photoButton}
                  >
                    <ChevronRightIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
            {photos.length < MAX_PHOTOS && (
              <button
                type="button"
                disabled={actions.saving}
                onClick={() => fileInput.current?.click()}
                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-xs font-medium text-slate-500 hover:border-blue-400 hover:text-blue-600 disabled:opacity-50"
              >
                <ImagePlusIcon className="h-5 w-5" />
                Adicionar fotos
              </button>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={PHOTO_ACCEPT}
            className="hidden"
            aria-label={`Fotos do ${info.singular}`}
            onChange={(event) => {
              handleFiles(Array.from(event.target.files ?? []));
              // Permite escolher o mesmo arquivo de novo
              event.target.value = "";
            }}
          />
        </div>

        <Toggle
          checked={active}
          onChange={setActive}
          label="Ativo no catálogo"
          helper={`Desligado, o bot e a IA não mostram este ${info.singular}.`}
        />

        <div className="flex justify-end gap-3 pt-1">
          <Button type="button" variant="ghost" onClick={close} disabled={actions.saving}>
            Cancelar
          </Button>
          <Button type="submit" disabled={actions.saving} className="rounded-full">
            {actions.saving ? "Salvando..." : "Salvar"}
          </Button>
        </div>
      </form>
    </AgendaModal>
  );
};
