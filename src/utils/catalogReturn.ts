export const CATALOG_RETURN_STORAGE_KEY = 'tokpa_catalog_return';

export interface CatalogReturnContext {
  focusId?: string;
  page?: number;
  perPage?: number;
  cat?: string;
  q?: string;
  sort?: string;
}

export interface DetailReturnSearch {
  fromQ?: string;
  fromCat?: string;
  fromPage?: number;
  fromPerPage?: number;
  fromSort?: string;
}

export function saveCatalogReturn(ctx: CatalogReturnContext): void {
  try {
    sessionStorage.setItem(CATALOG_RETURN_STORAGE_KEY, JSON.stringify(ctx));
  } catch {
    /* ignore storage errors */
  }
}

export function readCatalogReturn(): CatalogReturnContext | null {
  try {
    const raw = sessionStorage.getItem(CATALOG_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as CatalogReturnContext) : null;
  } catch {
    return null;
  }
}

export function clearCatalogReturn(): void {
  try {
    sessionStorage.removeItem(CATALOG_RETURN_STORAGE_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function buildCatalogSearch(ctx: CatalogReturnContext): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (ctx.q) out.q = ctx.q;
  if (ctx.cat && ctx.cat !== 'all') out.cat = ctx.cat;
  if (ctx.page && ctx.page > 1) out.page = ctx.page;
  if (ctx.perPage && ctx.perPage !== 12) out.perPage = ctx.perPage;
  if (ctx.sort && ctx.sort !== 'pop') out.sort = ctx.sort;
  if (ctx.focusId) {
    out.focus = /^\d+$/.test(ctx.focusId) ? Number(ctx.focusId) : ctx.focusId;
  }
  return out;
}

export function buildDetailReturnSearch(ctx: CatalogReturnContext): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (ctx.q) out.fromQ = ctx.q;
  if (ctx.cat && ctx.cat !== 'all') out.fromCat = ctx.cat;
  if (ctx.page && ctx.page > 1) out.fromPage = ctx.page;
  if (ctx.perPage && ctx.perPage !== 12) out.fromPerPage = ctx.perPage;
  if (ctx.sort && ctx.sort !== 'pop') out.fromSort = ctx.sort;
  return out;
}

export function resolveCatalogBackSearch(
  detailSearch: DetailReturnSearch | undefined,
  focusId: string | number,
): Record<string, string | number> {
  const focus = String(focusId);
  const stored = readCatalogReturn();
  const matchesStored = stored?.focusId === focus;

  const q = detailSearch?.fromQ ?? (matchesStored ? stored?.q : undefined);
  const cat = detailSearch?.fromCat ?? (matchesStored ? stored?.cat : undefined);
  const page = detailSearch?.fromPage ?? (matchesStored ? stored?.page : undefined);
  const perPage = detailSearch?.fromPerPage ?? (matchesStored ? stored?.perPage : undefined);
  const sort = detailSearch?.fromSort ?? (matchesStored ? stored?.sort : undefined);

  return buildCatalogSearch({ q, cat, page, perPage, sort, focusId: focus });
}
