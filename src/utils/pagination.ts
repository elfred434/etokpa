export type PaginationItem = number | 'ellipsis';

/**
 * Calcule une plage de pagination fenêtrée avec ellipses pour éviter le débordement
 * lorsque le catalogue comporte des dizaines ou centaines de pages.
 */
export function getPaginationItems(
  currentPage: number,
  totalPages: number,
  siblingCount = 1,
): PaginationItem[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal);

  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  let left = Math.max(2, safeCurrent - siblingCount);
  let right = Math.min(safeTotal - 1, safeCurrent + siblingCount);

  if (safeCurrent <= 3) {
    left = 2;
    right = Math.min(safeTotal - 1, 4);
  } else if (safeCurrent >= safeTotal - 2) {
    left = Math.max(2, safeTotal - 3);
    right = safeTotal - 1;
  }

  const items: PaginationItem[] = [1];

  if (left > 3) {
    items.push('ellipsis');
  } else if (left === 3) {
    items.push(2);
  }

  for (let p = left; p <= right; p++) {
    items.push(p);
  }

  if (right < safeTotal - 2) {
    items.push('ellipsis');
  } else if (right === safeTotal - 2) {
    items.push(safeTotal - 1);
  }

  items.push(safeTotal);
  return items;
}
