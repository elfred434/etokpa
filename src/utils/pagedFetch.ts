// Utilitaire générique de chargement découpé par lots (chunks) pour les listes volumineuses côté administration.
import { listOf, unwrap } from '../services/api/unwrap';

export interface PagedFetchProgress {
  loaded: number;
  total: number;
  page: number;
  lastPage: number;
  capped: boolean;
  done: boolean;
}

export interface PagedFetchOptions<T> {
  batchSize?: number;
  maxPages?: number;
  isAlive?: () => boolean;
  stopWhen?: (pageRows: T[], allSoFar: T[]) => boolean;
  onChunk?: (allSoFar: T[], progress: PagedFetchProgress) => void;
  mapRow?: (raw: unknown) => T;
}

export interface PagedFetchResult<T> {
  rows: T[];
  total: number;
  lastPage: number;
  capped: boolean;
}

interface PaginationMeta {
  lastPage: number;
  total: number;
}

function readPaginationMeta(res: unknown, fallbackCount: number): PaginationMeta {
  const raw = res as Record<string, unknown> | null | undefined;
  const inner = unwrap(res) as Record<string, unknown> | null | undefined;
  const meta =
    (raw?.meta as Record<string, unknown> | undefined) ??
    (inner?.meta as Record<string, unknown> | undefined) ??
    (raw as Record<string, unknown> | undefined) ??
    (inner as Record<string, unknown> | undefined);
  const rawLast = Number(meta?.last_page ?? 1);
  const lastPage = Number.isFinite(rawLast) && rawLast >= 1 ? rawLast : 1;
  const rawTotal = Number(meta?.total ?? fallbackCount);
  const total = Number.isFinite(rawTotal) && rawTotal >= fallbackCount ? rawTotal : fallbackCount;
  return { lastPage, total };
}

export async function fetchPagedChunks<T = Record<string, unknown>>(
  fetchPage: (page: number) => Promise<unknown>,
  options: PagedFetchOptions<T> = {},
): Promise<PagedFetchResult<T>> {
  const batchSize = Math.max(1, options.batchSize ?? 4);
  const maxPages = Math.max(1, options.maxPages ?? 100);
  const isAlive = options.isAlive ?? (() => true);
  const mapRow = options.mapRow ?? ((raw: unknown) => raw as T);

  const firstRes = await fetchPage(1);
  if (!isAlive()) {
    return { rows: [], total: 0, lastPage: 1, capped: false };
  }

  const firstRows = listOf(firstRes).map(mapRow);
  const acc: T[] = [...firstRows];
  const { lastPage: reportedLast, total: reportedTotal } = readPaginationMeta(firstRes, acc.length);
  const effectiveLast = Math.min(reportedLast, maxPages);
  const capped = reportedLast > maxPages;
  const stoppedAfterFirst = Boolean(options.stopWhen?.(firstRows, acc));
  const doneAfterFirst = effectiveLast <= 1 || stoppedAfterFirst;

  options.onChunk?.([...acc], {
    loaded: acc.length,
    total: Math.max(reportedTotal, acc.length),
    page: 1,
    lastPage: effectiveLast,
    capped,
    done: doneAfterFirst,
  });

  if (doneAfterFirst) {
    return {
      rows: acc,
      total: Math.max(reportedTotal, acc.length),
      lastPage: reportedLast,
      capped,
    };
  }

  for (let start = 2; start <= effectiveLast; start += batchSize) {
    const pages: number[] = [];
    for (let p = start; p < start + batchSize && p <= effectiveLast; p += 1) {
      pages.push(p);
    }

    const responses = await Promise.all(pages.map((p) => fetchPage(p)));
    if (!isAlive()) {
      return { rows: acc, total: Math.max(reportedTotal, acc.length), lastPage: reportedLast, capped };
    }

    let shouldStop = false;
    let lastProcessedPage = pages[pages.length - 1] ?? start;
    for (let i = 0; i < responses.length; i += 1) {
      const pageRows = listOf(responses[i]).map(mapRow);
      acc.push(...pageRows);
      lastProcessedPage = pages[i] ?? lastProcessedPage;
      if (pageRows.length === 0 || options.stopWhen?.(pageRows, acc)) {
        shouldStop = true;
        break;
      }
    }

    const isLastBatch = shouldStop || lastProcessedPage >= effectiveLast;
    options.onChunk?.([...acc], {
      loaded: acc.length,
      total: Math.max(reportedTotal, acc.length),
      page: lastProcessedPage,
      lastPage: effectiveLast,
      capped,
      done: isLastBatch,
    });

    if (shouldStop) break;
  }

  return {
    rows: acc,
    total: Math.max(reportedTotal, acc.length),
    lastPage: reportedLast,
    capped,
  };
}

export async function findPagedItem<T = Record<string, unknown>>(
  fetchPage: (page: number) => Promise<unknown>,
  predicate: (item: T) => boolean,
  options: { batchSize?: number; maxPages?: number; isAlive?: () => boolean; mapRow?: (raw: unknown) => T } = {},
): Promise<T | null> {
  let match: T | null = null;
  await fetchPagedChunks<T>(fetchPage, {
    batchSize: options.batchSize ?? 4,
    maxPages: options.maxPages ?? 100,
    isAlive: options.isAlive,
    mapRow: options.mapRow,
    stopWhen: (pageRows) => {
      const found = pageRows.find(predicate);
      if (found) {
        match = found;
        return true;
      }
      return false;
    },
  });
  return match;
}
