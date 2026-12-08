export const catalogSorts = ["", "year", "added", "size"] as const;

export type CatalogSort = (typeof catalogSorts)[number];

export interface CatalogQuery {
  q: string;
  type: string;
  category: string;
  purpose: string;
  tag: string;
  sort: CatalogSort;
  page: number;
}

export const defaultCatalogQuery = (): CatalogQuery => ({
  q: "",
  type: "",
  category: "",
  purpose: "",
  tag: "",
  sort: "",
  page: 1,
});

export function catalogQueryFromParams(params: URLSearchParams): CatalogQuery {
  const sort = params.get("sort") ?? "";
  return {
    ...defaultCatalogQuery(),
    q: params.get("q") ?? "",
    type: params.get("type") ?? "",
    category: params.get("category") ?? "",
    purpose: params.get("purpose") ?? "",
    tag: params.get("tag") ?? "",
    sort: catalogSorts.includes(sort as CatalogSort) ? (sort as CatalogSort) : "",
    page: Math.max(1, Number(params.get("page")) || 1),
  };
}

export function catalogQueryToParams(query: CatalogQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.type) params.set("type", query.type);
  if (query.category) params.set("category", query.category);
  if (query.purpose) params.set("purpose", query.purpose);
  if (query.tag) params.set("tag", query.tag);
  if (query.sort) params.set("sort", query.sort);
  if (query.page > 1) params.set("page", String(query.page));
  return params;
}
