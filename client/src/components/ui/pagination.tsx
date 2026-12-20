import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
}

/**
 * Generates a compact page number list with ellipsis markers when totalPages > 7.
 * Example for page 5 of 12: [1, 'ellipsis', 4, 5, 6, 'ellipsis', 12]
 */
function getPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) {
    pages.push('ellipsis');
  }

  for (let p = left; p <= right; p++) {
    pages.push(p);
  }

  if (right < totalPages - 1) {
    pages.push('ellipsis');
  }

  pages.push(totalPages);
  return pages;
}

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50],
  itemLabel = 'data',
  className = '',
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startItem = total > 0 ? (safePage - 1) * pageSize + 1 : 0;
  const endItem = Math.min(safePage * pageSize, total);
  const pageNumbers = getPageNumbers(safePage, totalPages);

  if (total === 0) return null;

  return (
    <div
      className={`bg-white px-4 py-3 border-t border-[#e5e7eb] sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 ${className}`}
    >
      <div className="flex items-center gap-3 text-xs text-zinc-500 flex-wrap justify-center sm:justify-start">
        <p>
          Menampilkan <span className="font-semibold text-zinc-900">{startItem}</span> -{' '}
          <span className="font-semibold text-zinc-900">{endItem}</span> dari{' '}
          <span className="font-semibold text-zinc-900">{total}</span> {itemLabel}
        </p>

        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">|</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              aria-label="Jumlah data per halaman"
              className="h-7 px-2 border border-[#e5e7eb] rounded-md bg-white text-xs font-medium text-zinc-700 focus:outline-none focus:border-[#111111]"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} / hal
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <nav
          aria-label="Navigasi halaman"
          className="flex items-center gap-1 flex-wrap justify-center"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage - 1)}
            disabled={safePage <= 1}
            aria-label="Halaman sebelumnya"
            className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-[#111111] rounded-md shadow-none disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>

          {pageNumbers.map((item, idx) =>
            item === 'ellipsis' ? (
              <span
                key={`ellipsis-${idx}`}
                className="h-8 min-w-[28px] px-1 inline-flex items-center justify-center text-xs font-medium text-zinc-400 select-none"
              >
                ...
              </span>
            ) : (
              <Button
                key={item}
                type="button"
                variant={item === safePage ? 'default' : 'outline'}
                size="sm"
                onClick={() => onPageChange(item)}
                aria-current={item === safePage ? 'page' : undefined}
                aria-label={`Halaman ${item}`}
                className={`h-8 min-w-[32px] px-2.5 text-xs font-semibold rounded-md shadow-none transition-colors ${
                  item === safePage
                    ? 'bg-[#111111] hover:bg-[#242424] text-white border-[#111111]'
                    : 'border-[#e5e7eb] bg-white text-zinc-700 hover:bg-zinc-50 hover:text-[#111111]'
                }`}
              >
                {item}
              </Button>
            )
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPageChange(safePage + 1)}
            disabled={safePage >= totalPages}
            aria-label="Halaman berikutnya"
            className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-[#111111] rounded-md shadow-none disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </nav>
      )}
    </div>
  );
}
