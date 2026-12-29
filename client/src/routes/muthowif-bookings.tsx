import { createFileRoute, redirect, Link } from "@tanstack/react-router"
import { useMemo, useState } from "react"
import { PageLayout } from "@/components/layout/PageLayout"
import { DataTable, type Column } from "@/components/ui/data-table"
import { ListToolbar } from "@/components/ui/list-toolbar"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Users, Plus, Eye } from "lucide-react"
import { authService } from "@/lib/auth"
import { useMuthowifBookings } from "@/lib/queries/muthowifBookings"
import { formatCurrency } from "@/lib/utils"
import { formatOperationalDate, OPERATIONAL_TIMEZONE } from "@/lib/date"

export const Route = createFileRoute("/muthowif-bookings")({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated()

    if (!isAuthenticated) {
      throw redirect({ to: "/login" })
    }
  },
  component: MuthowifBookingsPage
})

function MuthowifBookingsPage() {
  const { data: bookings = [], isLoading } = useMuthowifBookings()
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [paymentFilter, setPaymentFilter] = useState("all")

  const filteredBookings = useMemo(() => {
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return bookings.filter((b: any) => {
      const haystack = [
        b.number || "",
        b.clientName || "",
        b.guestName || "",
        (b.events || []).join(" "),
      ]
        .join(" ")
        .toLowerCase()
      const matchesSearch = tokens.length === 0 || tokens.every((t) => haystack.includes(t))
      const matchesStatus = statusFilter === "all" || b.status === statusFilter
      const effectivePayment = b.paymentStatus || "unpaid"
      const matchesPayment = paymentFilter === "all" || effectivePayment === paymentFilter
      return matchesSearch && matchesStatus && matchesPayment
    })
  }, [bookings, search, statusFilter, paymentFilter])

  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "all" || paymentFilter !== "all"
  const resetFilters = () => {
    setSearch("")
    setStatusFilter("all")
    setPaymentFilter("all")
  }

  const columns: Column<any>[] = [
    {
      key: "number",
      header: "Order Number",
      sortable: true,
      width: "w-36",
      render: (booking) => (
        <span className="font-semibold text-gray-800 font-mono text-xs">{booking.number}</span>
      ),
    },
    {
      key: "clientName",
      header: "Agen",
      sortable: true,
      render: (booking) => {
        const agent = (booking.clientName || "").trim()
        const guest = (booking.guestName || "").trim()
        const isAgentOrder = Boolean(agent && guest && agent.toLowerCase() !== guest.toLowerCase())
        if (!isAgentOrder) {
          return <span className="text-xs text-zinc-400">-</span>
        }
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/70">
            {agent}
          </span>
        )
      },
    },
    {
      key: "guestName",
      header: "Tamu",
      sortable: true,
      render: (booking) => (
        <div>
          <div className="font-semibold text-zinc-900">{booking.guestName}</div>
          <div className="text-zinc-500 text-xs mt-0.5 flex items-center gap-1">
            <Users className="w-3 h-3 text-zinc-400" />
            <span>{booking.totalPax} Pax</span>
          </div>
        </div>
      ),
    },
    {
      key: "events",
      header: "Event",
      render: (booking) => (
        <span className="text-gray-800 font-medium text-xs">
          {(booking.events || []).join(", ") || "-"}
        </span>
      ),
    },
    {
      key: "dateTime",
      header: "Date & Time",
      sortable: true,
      width: "w-44",
      render: (booking) => (
        <div>
          <div className="text-gray-800 font-mono text-xs">
            {formatOperationalDate(booking.dateTime, "medium")}
          </div>
          <div className="text-gray-500 font-mono text-[11px] mt-0.5">
            {new Intl.DateTimeFormat("id-ID", {
              timeZone: OPERATIONAL_TIMEZONE,
              hour: "2-digit",
              minute: "2-digit",
            }).format(new Date(booking.dateTime))}{" "}
            WAS
          </div>
        </div>
      ),
    },
    {
      key: "totalAmount",
      header: "Total Amount",
      sortable: true,
      width: "w-36",
      render: (booking) => (
        <div>
          <span className="font-semibold text-[#111111] font-mono text-xs">
            {formatCurrency(parseFloat(booking.totalAmount || "0"), booking.currency || "SAR")}
          </span>
          {booking.paymentStatus && (
            <div className="mt-1">
              <Badge
                variant="outline"
                className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none ${
                  booking.paymentStatus === "paid"
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : booking.paymentStatus === "partial"
                      ? "bg-amber-50 text-amber-700 border-amber-200"
                      : "bg-zinc-50 text-zinc-600 border-zinc-200"
                }`}
              >
                {booking.paymentStatus === "paid"
                  ? "Lunas"
                  : booking.paymentStatus === "partial"
                    ? "Sebagian"
                    : "Belum Bayar"}
              </Badge>
            </div>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      width: "w-28",
      render: (booking) => (
        <Badge
          variant="outline"
          className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none capitalize ${getStatusColor(booking.status)}`}
        >
          {booking.status}
        </Badge>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      width: "w-28",
      render: (booking) => (
        <Link to="/muthowif-booking-detail/$id" params={{ id: String(booking.id) }}>
          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2.5 border-[#e5e7eb] text-xs font-medium hover:bg-gray-50 text-[#111111] flex items-center space-x-1 rounded-md"
          >
            <Eye className="h-3.5 w-3.5 text-gray-500" />
            <span>Details</span>
          </Button>
        </Link>
      ),
    },
  ]

  return (
    <PageLayout
      title="Muthowif Orders"
      subtitle="Kelola pemesanan layanan muthowif umrah dan city tour"
      actions={
        <Link to="/create-muthowif-booking">
          <Button className="bg-[#111111] hover:bg-[#242424] text-white flex items-center space-x-2 h-9 px-4 rounded-md font-medium text-sm transition-colors border border-transparent shadow-sm">
            <Plus className="h-4 w-4 mr-2" />
            <span>Buat Pesanan Muthowif</span>
          </Button>
        </Link>
      }
    >
      <div className="space-y-4">
        <ListToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Cari nomor order, nama agen, nama tamu (bisa kombinasi 'agen tamu'), atau event..."
          filters={[
            {
              key: "status",
              label: "Filter Status",
              value: statusFilter,
              onChange: setStatusFilter,
              options: [
                { value: "all", label: "Status: Semua" },
                { value: "pending", label: "Pending" },
                { value: "confirmed", label: "Confirmed" },
                { value: "completed", label: "Completed" },
                { value: "cancelled", label: "Cancelled" },
              ],
            },
            {
              key: "paymentStatus",
              label: "Filter Pembayaran",
              value: paymentFilter,
              onChange: setPaymentFilter,
              options: [
                { value: "all", label: "Bayar: Semua" },
                { value: "paid", label: "Lunas" },
                { value: "partial", label: "Sebagian" },
                { value: "unpaid", label: "Belum Bayar" },
              ],
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
          filteredCount={filteredBookings.length}
          totalCount={bookings.length}
          itemLabel="order muthowif"
        />

        <div className="overflow-hidden border border-[#e5e7eb] rounded-xl bg-white shadow-none">
          <DataTable
            data={filteredBookings}
            columns={columns}
            loading={isLoading}
            itemLabel="order muthowif"
            emptyMessage={
              hasActiveFilters
                ? "Tidak ada order muthowif yang sesuai filter."
                : "Belum ada order muthowif"
            }
            noCard={true}
          />
        </div>
      </div>
    </PageLayout>
  )
}

function getStatusColor(status: string) {
  switch (status?.toLowerCase()) {
    case "confirmed":
      return "bg-emerald-50 text-emerald-700 border-emerald-200/30"
    case "completed":
      return "bg-blue-50 text-blue-700 border-blue-200/30"
    case "cancelled":
      return "bg-rose-50 text-rose-700 border-rose-200/30"
    default:
      return "bg-amber-50 text-amber-700 border-amber-200/30"
  }
}
