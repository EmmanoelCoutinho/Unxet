import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PRODUCTS_PAGE, deleteProduct, hasActiveProducts, listProducts, saveProduct } from "../api/catalog";
import type { ProductInput, ProductStatusFilter } from "../types";

const catalogKey = ["catalog"] as const;

export const useProducts = (clinicId: string | null, search: string, status: ProductStatusFilter) => {
  const query = useInfiniteQuery({
    queryKey: [...catalogKey, "products", clinicId, search, status],
    queryFn: ({ pageParam }) => listProducts({ clinicId: clinicId!, search, status, page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.products.length === PRODUCTS_PAGE && pages.length * PRODUCTS_PAGE < last.total ? pages.length : undefined,
    enabled: Boolean(clinicId),
    // Digitar na busca não pisca a tela
    placeholderData: keepPreviousData,
  });
  const pages = query.data?.pages ?? [];
  return {
    products: pages.flatMap((page) => page.products),
    total: pages[0]?.total ?? 0,
    loading: query.isLoading,
    error: query.error,
    retry: query.refetch,
    hasMore: query.hasNextPage,
    loadMore: query.fetchNextPage,
    loadingMore: query.isFetchingNextPage,
  };
};

/** Tem produto ativo para mandar? Atualiza quando o catálogo muda. */
export const useHasActiveProducts = (clinicId: string | null, enabled: boolean) => {
  const query = useQuery({
    queryKey: [...catalogKey, "has-active", clinicId],
    queryFn: () => hasActiveProducts(clinicId!),
    enabled: Boolean(clinicId) && enabled,
    staleTime: 60_000,
  });
  return query.data === true;
};

export const useCatalogActions = (clinicId: string | null) => {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: catalogKey });

  const save = useMutation({
    mutationFn: (args: { id: string | null; input: ProductInput; onUploaded: (key: string, path: string) => void }) =>
      saveProduct({ clinicId: clinicId!, ...args }),
    onSettled,
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteProduct(clinicId!, id),
    onSettled,
  });
  return { save: save.mutateAsync, saving: save.isPending, remove: remove.mutateAsync };
};
