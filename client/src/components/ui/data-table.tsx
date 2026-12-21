import { ReactNode, useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Pagination } from '@/components/ui/pagination';
import { ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';

export interface Column<T> {
  key: keyof T | string;
  header: string;
  render?: (item: T) => ReactNode;
  sortable?: boolean;
  width?: string;
}

interface DataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  loading?: boolean;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
  };
  /** Enable automatic client-side pagination when server pagination prop is not provided (default: true) */
  paginate?: boolean;
  defaultPageSize?: number;
  itemLabel?: string;
  onSort?: (key: string, direction: 'asc' | 'desc') => void;
  emptyMessage?: string;
  noCard?: boolean;
}

export function DataTable<T extends object>({
  data,
  columns,
  loading = false,
  pagination,
  paginate = true,
  defaultPageSize = 10,
  itemLabel = 'data',
  onSort,
  emptyMessage = "No data available",
  noCard = false
}: DataTableProps<T>) {
  const [sortConfig, setSortConfig] = useState<{
    key: string;
    direction: 'asc' | 'desc';
  } | null>(null);
  const [clientPage, setClientPage] = useState(1);
  const [clientPageSize, setClientPageSize] = useState(defaultPageSize);

  const isClientPaginated = !pagination && paginate;
  const totalClientPages = Math.max(1, Math.ceil(data.length / clientPageSize));

  useEffect(() => {
    if (isClientPaginated && clientPage > totalClientPages) {
      setClientPage(1);
    }
  }, [isClientPaginated, clientPage, totalClientPages]);

  const safeClientPage = Math.min(clientPage, totalClientPages);
  const displayedData = isClientPaginated
    ? data.slice((safeClientPage - 1) * clientPageSize, safeClientPage * clientPageSize)
    : data;

  const handleSort = (key: string) => {
    let direction: 'asc' | 'desc' = 'asc';

    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }

    setSortConfig({ key, direction });
    onSort?.(key, direction);
  };

  const getSortIcon = (key: string) => {
    if (!sortConfig || sortConfig.key !== key) {
      return <ArrowUpDown className="h-4 w-4" />;
    }

    return sortConfig.direction === 'asc'
      ? <ArrowUp className="h-4 w-4" />
      : <ArrowDown className="h-4 w-4" />;
  };

  const renderCell = (item: T, column: Column<T>) => {
    if (column.render) {
      return column.render(item);
    }

    const value = item[column.key as keyof T];
    return value?.toString() || '-';
  };

  if (loading) {
    const pulseContent = (
      <div className="animate-pulse">
        <div className="border-b border-gray-200 bg-gray-50 px-6 py-3">
          <div className="flex space-x-4">
            {columns.map((_, index) => (
              <div key={index} className="h-4 bg-gray-200 rounded flex-1"></div>
            ))}
          </div>
        </div>
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="border-b border-gray-200 px-6 py-4">
            <div className="flex space-x-4">
              {columns.map((_, colIndex) => (
                <div key={colIndex} className="h-4 bg-gray-200 rounded flex-1"></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );

    return noCard ? (
      <div className="overflow-hidden">
        {pulseContent}
      </div>
    ) : (
      <Card className="overflow-hidden">
        {pulseContent}
      </Card>
    );
  }

  const content = (
    <>
      {/* Mobile Card View (Hidden on medium screens and up) */}
      <div className="md:hidden flex flex-col gap-3 p-4 bg-gray-50/50">
        {displayedData.length === 0 ? (
          <div className="text-center text-gray-500 py-8 text-sm">
            {emptyMessage}
          </div>
        ) : (
          displayedData.map((item, index) => (
            <div key={index} className="bg-white border border-[#e5e7eb] rounded-xl p-4 shadow-sm flex flex-col gap-3">
              {columns.map((column) => (
                <div key={column.key.toString()} className="flex flex-col gap-1 border-b border-gray-50 pb-2 last:border-0 last:pb-0">
                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                    {column.header}
                  </span>
                  <div className="text-sm text-gray-900">
                    {renderCell(item, column)}
                  </div>
                </div>
              ))}
            </div>
          ))
        )}
      </div>

      {/* Desktop Table View (Hidden on small screens) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 w-full">
          <thead className="bg-gray-50">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key.toString()}
                  className={`px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider ${column.width || ''
                    }`}
                >
                  {column.sortable ? (
                    <button
                      onClick={() => handleSort(column.key.toString())}
                      className="flex items-center space-x-1 hover:text-gray-700"
                    >
                      <span>{column.header}</span>
                      {getSortIcon(column.key.toString())}
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {displayedData.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-6 py-12 text-center text-gray-500"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              displayedData.map((item, index) => (
                <tr key={index} className="hover:bg-gray-50 transition-colors">
                  {columns.map((column) => (
                    <td
                      key={column.key.toString()}
                      className="px-6 py-4 whitespace-nowrap text-sm text-gray-900"
                    >
                      {renderCell(item, column)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pagination ? (
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          onPageChange={pagination.onPageChange}
          onPageSizeChange={pagination.onPageSizeChange}
          itemLabel={itemLabel}
        />
      ) : isClientPaginated && data.length > 0 ? (
        <Pagination
          page={safeClientPage}
          pageSize={clientPageSize}
          total={data.length}
          onPageChange={setClientPage}
          onPageSizeChange={(newSize) => {
            setClientPageSize(newSize);
            setClientPage(1);
          }}
          itemLabel={itemLabel}
        />
      ) : null}
    </>
  );

  return noCard ? (
    <div className="overflow-x-auto w-full">
      {content}
    </div>
  ) : (
    <Card className="overflow-hidden">
      {content}
    </Card>
  );
}