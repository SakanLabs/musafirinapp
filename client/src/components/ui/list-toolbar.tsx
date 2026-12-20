import { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, X } from 'lucide-react';

export interface ListFilterOption {
  value: string;
  label: string;
}

export interface ListFilterConfig {
  key: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ListFilterOption[];
}

export interface ListToolbarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  filters?: ListFilterConfig[];
  extraControls?: ReactNode;
  onReset?: () => void;
  hasActiveFilters?: boolean;
  filteredCount?: number;
  totalCount?: number;
  itemLabel?: string;
  className?: string;
}

export function ListToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Cari data...',
  filters = [],
  extraControls,
  onReset,
  hasActiveFilters,
  filteredCount,
  totalCount,
  itemLabel = 'data',
  className = '',
}: ListToolbarProps) {
  const isFilterActive =
    hasActiveFilters !== undefined
      ? hasActiveFilters
      : Boolean(searchValue.trim()) ||
        filters.some((f) => f.value !== 'all' && f.value !== '');

  return (
    <div
      className={`bg-white border border-[#e5e7eb] rounded-xl p-4 shadow-none ${className}`}
    >
      <div className="flex flex-col lg:flex-row gap-3">
        {/* Search Input */}
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400 pointer-events-none" />
          <Input
            placeholder={searchPlaceholder}
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            className="pl-9 pr-9 h-10 border-[#e5e7eb] rounded-lg bg-white text-sm focus-visible:ring-0 focus-visible:border-[#111111] shadow-none"
          />
          {searchValue && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Hapus pencarian"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 p-0.5 rounded-full hover:bg-zinc-100 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Filter Dropdowns & Extra Controls */}
        {(filters.length > 0 || extraControls || (isFilterActive && onReset)) && (
          <div className="flex flex-wrap items-center gap-2">
            {filters.map((filter) => (
              <select
                key={filter.key}
                value={filter.value}
                onChange={(e) => filter.onChange(e.target.value)}
                aria-label={filter.label}
                title={filter.label}
                className="h-10 px-3 border border-[#e5e7eb] rounded-lg bg-white text-xs font-medium text-zinc-700 focus:outline-none focus:border-[#111111] transition-colors cursor-pointer"
              >
                {filter.options.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            ))}

            {extraControls}

            {isFilterActive && onReset && (
              <Button
                type="button"
                variant="ghost"
                onClick={onReset}
                className="h-10 px-3 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 text-xs font-semibold rounded-lg flex items-center shadow-none"
                title="Reset semua filter"
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Reset
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Results count indicator */}
      {filteredCount !== undefined && totalCount !== undefined && (
        <div className="mt-3 pt-3 border-t border-zinc-100 flex items-center justify-between text-xs text-zinc-500">
          <div>
            Menampilkan <span className="font-semibold text-zinc-900">{filteredCount}</span> dari{' '}
            <span className="font-semibold text-zinc-900">{totalCount}</span> {itemLabel}
            {isFilterActive && <span className="ml-1.5 text-zinc-400 italic">(filter aktif)</span>}
          </div>
          {isFilterActive && onReset && (
            <button
              type="button"
              onClick={onReset}
              className="text-[11px] text-zinc-500 hover:text-zinc-900 underline"
            >
              Hapus semua filter
            </button>
          )}
        </div>
      )}
    </div>
  );
}
