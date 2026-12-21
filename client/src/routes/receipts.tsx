import { createFileRoute, redirect, Link } from "@tanstack/react-router"
import { toast } from "sonner"
import { PageLayout } from "@/components/layout/PageLayout"
import { DataTable, Column } from "@/components/ui/data-table"
import { ListToolbar } from "@/components/ui/list-toolbar"
import { Button } from "@/components/ui/button"
import {
  Receipt as ReceiptIcon,
  Download,
  Eye,
  Loader2,
  FileText,
  Plus,
  MessageCircle
} from "lucide-react"
import { formatCurrency, formatDate } from "@/lib/utils"
import { useReceipts, type Receipt } from "@/lib/queries/receipts"
import { useMemo, useState } from "react"
import { authService } from "@/lib/auth"

export const Route = createFileRoute("/receipts")({
  beforeLoad: async () => {
    // Check if user is authenticated
    const isAuthenticated = await authService.isAuthenticated()
    if (!isAuthenticated) {
      throw redirect({ to: '/login' })
    }

    // Check if user is admin, finance or owner
    const hasAccess = await authService.isAdminOrFinance()
    if (!hasAccess) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: ReceiptsPage
})

function ReceiptsPage() {
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [searchQuery, setSearchQuery] = useState("")
  const [currencyFilter, setCurrencyFilter] = useState("all")

  // Fetch receipts using TanStack Query
  const { data: receiptsResponse, isLoading, error } = useReceipts(currentPage, pageSize)

  const receipts = receiptsResponse?.data || []
  const pagination = receiptsResponse?.pagination

  const filteredReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return receipts.filter((r) => {
      const matchesSearch =
        !q ||
        (r.number || "").toLowerCase().includes(q) ||
        (r.clientName || "").toLowerCase().includes(q) ||
        (r.bookingCode || "").toLowerCase().includes(q) ||
        (r.invoiceNumber || "").toLowerCase().includes(q)
      const matchesCurrency = currencyFilter === "all" || (r.currency || "").toUpperCase() === currencyFilter
      return matchesSearch && matchesCurrency
    })
  }, [receipts, searchQuery, currencyFilter])

  const hasActiveFilters = Boolean(searchQuery.trim()) || currencyFilter !== "all"
  const resetFilters = () => {
    setSearchQuery("")
    setCurrencyFilter("all")
  }

  // Define columns for receipts table
  const receiptColumns: Column<Receipt>[] = [
    {
      key: 'number',
      header: 'Receipt Number',
      sortable: true,
      width: 'w-36'
    },
    {
      key: 'clientName',
      header: 'Client',
      sortable: true
    },
    {
      key: 'bookingCode',
      header: 'Booking',
      sortable: true,
      width: 'w-24'
    },
    {
      key: 'invoiceNumber',
      header: 'Invoice',
      sortable: true,
      width: 'w-32'
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (receipt) => formatCurrency(receipt.amount, receipt.currency),
      sortable: true,
      width: 'w-32'
    },
    {
      key: 'issueDate',
      header: 'Issue Date',
      render: (receipt) => formatDate(receipt.issueDate),
      sortable: true,
      width: 'w-28'
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (receipt) => (
        <div className="flex items-center space-x-1">
          <Button
            size="icon"
            variant="ghost"
            asChild
            title="View Receipt Detail"
            className="h-8 w-8 text-zinc-500 hover:text-[#111111] hover:bg-zinc-100 rounded-full"
          >
            <Link to="/receipt-detail" search={{ number: receipt.number, id: String(receipt.id || '') }}>
              <Eye className="h-4 w-4" />
            </Link>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            onClick={() => {
              const API_BASE_URL = import.meta.env.VITE_API_URL || window.location.origin.replace(':5173', ':3000');
              window.open(`${API_BASE_URL}/api/receipts/number/${receipt.number}/download`, '_blank');
            }}
            title="Download PDF"
            className="h-8 w-8 text-zinc-500 hover:text-[#111111] hover:bg-zinc-100 rounded-full"
          >
            <Download className="h-4 w-4" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-full"
            onClick={() => {
              const API_BASE_URL = import.meta.env.VITE_API_URL || window.location.origin.replace(':5173', ':3000');
              const pdfUrl = `${API_BASE_URL}/api/receipts/number/${receipt.number}/download`;
              const msg = [
                `Assalamu'alaikum *${receipt.clientName}* 🙏`,
                ``,
                `Pembayaran Anda sudah kami terima, berikut kwitansinya:`,
                `🧳 No. Kwitansi: *${receipt.number}*`,
                `💰 Jumlah: *${formatCurrency(receipt.amount, receipt.currency)}*`,
                `📅 Tanggal: ${formatDate(receipt.issueDate)}`,
                ``,
                `Download PDF: ${pdfUrl}`,
                ``,
                `Terima kasih atas kepercayaannya ❤️`,
              ].join('\n');
              window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
            }}
            title="Kirim via WhatsApp"
          >
            <MessageCircle className="h-4 w-4" />
          </Button>
        </div>
      ),
      width: 'w-24'
    }
  ]

  // Calculate summary stats
  const totalReceipts = pagination?.total || 0
  const totalAmount = receipts.reduce((sum, receipt) => sum + parseInt(receipt.amount), 0)

  return (
    <PageLayout
      title="Receipts"
      subtitle="Kelola kwitansi pembayaran dan tanda terima transaksi"
      actions={
        <div className="flex items-center space-x-2.5">
          <Button 
            className="bg-[#111111] hover:bg-[#242424] text-white h-9 px-4 rounded-md text-xs font-semibold transition-colors border border-transparent shadow-none"
            asChild
          >
            <Link to="/create-receipt">
              <Plus className="h-4 w-4 mr-2 text-white" />
              Create Receipt
            </Link>
          </Button>
        </div>
      }
    >
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        <div className="border border-[#e5e7eb] rounded-xl bg-white p-5 shadow-none flex flex-col justify-between hover:border-[#111111]/30 transition-all">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Total Kwitansi</h3>
              <p className="text-2xl font-bold text-[#111111] tracking-tight">{totalReceipts}</p>
            </div>
            <ReceiptIcon className="h-5 w-5 text-zinc-400" />
          </div>
        </div>

        <div className="border border-[#e5e7eb] rounded-xl bg-white p-5 shadow-none flex flex-col justify-between hover:border-[#111111]/30 transition-all">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Halaman Ini</h3>
              <p className="text-2xl font-bold text-[#111111] tracking-tight">{receipts.length}</p>
            </div>
            <FileText className="h-5 w-5 text-zinc-400" />
          </div>
        </div>

        <div className="border border-[#e5e7eb] rounded-xl bg-white p-5 shadow-none flex flex-col justify-between hover:border-[#111111]/30 transition-all">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Total Nilai Kwitansi</h3>
              <p className="text-2xl font-bold text-[#111111] tracking-tight">
                {formatCurrency(totalAmount.toString(), 'IDR')}
              </p>
            </div>
            <ReceiptIcon className="h-5 w-5 text-zinc-400" />
          </div>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <ListToolbar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Cari nomor kwitansi, nama client, nomor invoice, atau kode booking..."
        filters={[
          {
            key: "currency",
            label: "Filter Mata Uang",
            value: currencyFilter,
            onChange: setCurrencyFilter,
            options: [
              { value: "all", label: "Mata Uang: Semua" },
              { value: "SAR", label: "SAR" },
              { value: "USD", label: "USD" },
              { value: "IDR", label: "IDR" },
            ],
          },
        ]}
        hasActiveFilters={hasActiveFilters}
        onReset={resetFilters}
        filteredCount={filteredReceipts.length}
        totalCount={receipts.length}
        itemLabel="kwitansi di halaman ini"
        className="mb-4"
      />

      {/* Receipts Table Container */}
      <div className="overflow-hidden border border-[#e5e7eb] rounded-xl bg-white shadow-none">
        <div className="px-6 py-4 border-b border-[#e5e7eb] bg-white">
          <h3 className="text-sm font-bold text-[#111111] uppercase tracking-wider">All Receipts Registry</h3>
        </div>
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
            <span className="ml-2 text-zinc-500 text-sm">Loading receipts...</span>
          </div>
        ) : error ? (
          <div className="flex items-center justify-center py-12">
            <p className="text-red-500 text-sm font-medium">Error loading receipts. Please try again.</p>
          </div>
        ) : (
          <DataTable
            data={filteredReceipts}
            columns={receiptColumns}
            itemLabel="kwitansi"
            emptyMessage={hasActiveFilters ? "Tidak ada kwitansi yang sesuai filter." : "No receipts found"}
            noCard={true}
            pagination={
              pagination
                ? {
                    page: currentPage,
                    pageSize,
                    total: pagination.total,
                    onPageChange: (newPage) => setCurrentPage(newPage),
                    onPageSizeChange: (newSize) => {
                      setPageSize(newSize)
                      setCurrentPage(1)
                    },
                  }
                : undefined
            }
          />
        )}
      </div>
    </PageLayout>
  )
}