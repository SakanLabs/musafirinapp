import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useMemo, useState } from "react";
import { Plus, Eye, Edit, FileText, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable, type Column } from "@/components/ui/data-table";
import { ListToolbar } from "@/components/ui/list-toolbar";
import { PageLayout } from "@/components/layout/PageLayout";
import { formatCurrency, formatDate } from "@/lib/utils";
import { authService } from "@/lib/auth";
import {
  useTransportationBookings,
  TRANSPORTATION_ORDER_PROGRESS_STEPS,
  getTransportOrderProgressMeta,
  getTransportOrderProgressStatus,
  type TransportationBookingListItem,
} from "@/lib/queries/transportationBookings";
import { apiClient } from "@/lib/api";

export const Route = createFileRoute("/transportation-bookings")({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: "/login" });
    }
  },
  component: TransportationBookingsPage,
});

function formatVehicleLabel(vehicleType?: string): string {
  switch (vehicleType?.toLowerCase()) {
    case "hhr_train":
      return "HHR Train";
    case "gmc":
      return "GMC";
    case "staria":
      return "Staria";
    case "hiace":
      return "Hiace";
    case "coaster":
      return "Coaster";
    case "bus":
      return "Bus";
    case "sedan":
      return "Sedan";
    default:
      return vehicleType || "-";
  }
}

function getStatusColor(status: string) {
  switch (status?.toLowerCase()) {
    case "pending":
      return "bg-amber-50 text-amber-700 border-amber-200/50";
    case "confirmed":
      return "bg-blue-50 text-blue-700 border-blue-200/50";
    case "completed":
      return "bg-emerald-50 text-emerald-700 border-emerald-200/50";
    case "cancelled":
      return "bg-rose-50 text-rose-700 border-rose-200/50";
    default:
      return "bg-zinc-50 text-zinc-700 border-zinc-200/50";
  }
}

function TransportationBookingsPage() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [orderProgressFilter, setOrderProgressFilter] = useState("all");

  const { data: transportationBookings = [], isLoading, error } = useTransportationBookings();

  const filteredBookings = useMemo(() => {
    const tokens = searchTerm.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return transportationBookings.filter((booking) => {
      const routeText = (booking.routes || [])
        .map((r) => `${r.originLocation} ${r.destinationLocation} ${r.vehicleType} ${formatVehicleLabel(r.vehicleType)}`)
        .join(" ");
      const syarikahInv = booking.meta?.orderProgress?.syarikahInvoiceNumber || "";
      const haystack = [
        booking.number || "",
        booking.clientName || "",
        booking.customerName || "",
        booking.customerPhone || "",
        syarikahInv,
        routeText,
      ]
        .join(" ")
        .toLowerCase();
      const matchesSearch = tokens.length === 0 || tokens.every((t) => haystack.includes(t));

      const matchesStatus = statusFilter === "all" || booking.status === statusFilter;
      const effectivePaymentStatus = booking.paymentStatus || "unpaid";
      const matchesPayment = paymentFilter === "all" || effectivePaymentStatus === paymentFilter;
      const currentOrderProgress = getTransportOrderProgressStatus(booking.meta);
      const matchesOrderProgress =
        orderProgressFilter === "all" || currentOrderProgress === orderProgressFilter;

      return matchesSearch && matchesStatus && matchesPayment && matchesOrderProgress;
    });
  }, [transportationBookings, searchTerm, statusFilter, paymentFilter, orderProgressFilter]);

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    statusFilter !== "all" ||
    paymentFilter !== "all" ||
    orderProgressFilter !== "all";
  const resetFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setPaymentFilter("all");
    setOrderProgressFilter("all");
  };

  const handleDownloadInvoice = async (bookingId: number) => {
    const toastId = toast.loading("Memproses invoice...");
    try {
      const res = await apiClient.post<any>(`/api/transportation/${bookingId}/invoice`, {});
      const invoiceNumber = res?.number || res?.data?.number;
      if (invoiceNumber) {
        toast.success("Invoice berhasil digenerate!", { id: toastId });
        window.open(`/api/transportation/invoice/${encodeURIComponent(invoiceNumber.trim())}`, "_blank");
      } else {
        toast.error("Gagal mendapatkan nomor invoice", { id: toastId });
      }
    } catch (err) {
      console.error("Error generating invoice:", err);
      const msg = err instanceof Error ? err.message : "Gagal membuat/mengunduh invoice";
      toast.error(msg, { id: toastId });
    }
  };

  const handleDownloadReceipt = async (bookingId: number) => {
    const toastId = toast.loading("Memproses kwitansi...");
    try {
      const res = await apiClient.post<any>(`/api/transportation/${bookingId}/receipt`, {});
      const receiptNumber = res?.number || res?.data?.number;
      if (receiptNumber) {
        toast.success("Kwitansi berhasil digenerate!", { id: toastId });
        window.open(`/api/transportation/receipt/${encodeURIComponent(receiptNumber.trim())}`, "_blank");
      } else {
        toast.error("Gagal mendapatkan nomor kwitansi", { id: toastId });
      }
    } catch (err) {
      console.error("Error generating receipt:", err);
      const msg = err instanceof Error ? err.message : "Gagal membuat/mengunduh kwitansi";
      toast.error(msg, { id: toastId });
    }
  };

  const columns: Column<TransportationBookingListItem>[] = [
    {
      key: "number",
      header: "Booking Number",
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
        const agent = (booking.clientName || "").trim();
        const guest = (booking.customerName || "").trim();
        const isAgentOrder = Boolean(agent && guest && agent.toLowerCase() !== guest.toLowerCase());
        if (!isAgentOrder) {
          return <span className="text-xs text-zinc-400">-</span>;
        }
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/70">
            {agent}
          </span>
        );
      },
    },
    {
      key: "customerName",
      header: "Tamu",
      sortable: true,
      render: (booking) => (
        <div>
          <div className="font-semibold text-zinc-900">{booking.customerName}</div>
          <div className="text-xs text-zinc-500 mt-0.5">{booking.customerPhone || "-"}</div>
        </div>
      ),
    },
    {
      key: "routes",
      header: "Rute & Moda",
      render: (booking) => {
        const routes = booking.routes || [];
        if (routes.length === 0) {
          return <span className="text-xs text-zinc-500">{booking.routeCount || 0} rute</span>;
        }
        return (
          <div className="space-y-1.5 min-w-[240px] max-w-md whitespace-normal">
            {routes.map((r) => (
              <div key={r.id} className="flex items-start gap-1.5 text-xs leading-snug">
                <Badge
                  variant="outline"
                  className="text-[10px] font-semibold py-0 px-1.5 rounded bg-zinc-100 text-zinc-700 border-zinc-200 shadow-none shrink-0 mt-0.5"
                >
                  {formatVehicleLabel(r.vehicleType)}
                </Badge>
                <span className="text-zinc-800 font-medium break-words">
                  {r.originLocation} → {r.destinationLocation}
                </span>
              </div>
            ))}
          </div>
        );
      },
    },
    {
      key: "createdAt",
      header: "Tanggal",
      sortable: true,
      width: "w-32",
      render: (booking) => {
        const firstPickup = booking.routes?.[0]?.pickupDateTime;
        return (
          <div>
            <div className="text-gray-800 font-mono text-xs">
              {formatDate(firstPickup || booking.createdAt)}
            </div>
            {firstPickup && (
              <div className="text-[10px] text-zinc-400 mt-0.5">Pickup pertama</div>
            )}
          </div>
        );
      },
    },
    {
      key: "totalAmount",
      header: "Total",
      sortable: true,
      width: "w-36",
      render: (booking) => (
        <div>
          <div className="font-semibold text-[#111111] font-mono text-xs">
            {formatCurrency(booking.totalAmount.toString(), booking.currency)}
          </div>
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
          {booking.paymentStatus === "partial" && booking.paidAmount !== undefined && (
            <div className="text-[10px] font-mono text-emerald-600 font-semibold mt-0.5">
              Bayar: {formatCurrency(booking.paidAmount, booking.currency)}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "orderProgress",
      header: "Status Order",
      width: "w-44",
      render: (booking) => {
        const progressStatus = getTransportOrderProgressStatus(booking.meta);
        const progressMeta = getTransportOrderProgressMeta(progressStatus);
        const syarikahInv = booking.meta?.orderProgress?.syarikahInvoiceNumber;
        return (
          <div className="space-y-1">
            <Badge
              variant="outline"
              className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none ${progressMeta.badgeClass}`}
            >
              {progressMeta.shortLabel}
            </Badge>
            {syarikahInv && (
              <div className="text-[10px] font-mono text-zinc-500">
                Inv: {syarikahInv}
              </div>
            )}
          </div>
        );
      },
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
      width: "w-44",
      render: (booking) => (
        <div className="flex items-center space-x-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate({ to: `/transportation-booking-detail/${booking.id}` })}
            title="Lihat Detail"
            className="h-8 px-2.5 border-[#e5e7eb] text-xs font-medium hover:bg-gray-50 text-[#111111] flex items-center space-x-1 rounded-md"
          >
            <Eye className="h-3.5 w-3.5 text-gray-500" />
            <span>Details</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => navigate({ to: `/transportation-booking-edit/${booking.id}` })}
            title="Edit"
            className="h-8 w-8 p-0 text-gray-500 hover:text-[#111111] hover:bg-gray-50 rounded-md"
          >
            <Edit className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleDownloadInvoice(booking.id)}
            title="Unduh Invoice"
            className="h-8 w-8 p-0 text-gray-500 hover:text-[#111111] hover:bg-gray-50 rounded-md"
          >
            <FileText className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleDownloadReceipt(booking.id)}
            title="Unduh Kwitansi"
            className="h-8 w-8 p-0 text-gray-500 hover:text-[#111111] hover:bg-gray-50 rounded-md"
          >
            <Receipt className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const actions = (
    <Button
      onClick={() => navigate({ to: "/create-transportation-booking" })}
      className="bg-[#111111] hover:bg-[#242424] text-white flex items-center space-x-2 h-9 px-4 rounded-md font-medium text-sm transition-colors border border-transparent shadow-sm"
    >
      <Plus className="h-4 w-4 mr-2" />
      <span>Buat Pemesanan</span>
    </Button>
  );

  return (
    <PageLayout
      title="Pemesanan Transportasi"
      subtitle="Kelola pemesanan layanan transportasi"
      actions={actions}
    >
      <div className="space-y-4">
        <ListToolbar
          searchValue={searchTerm}
          onSearchChange={setSearchTerm}
          searchPlaceholder="Cari nomor booking, nama agen, nama tamu (bisa kombinasi 'agen tamu'), rute, atau inv syarikah..."
          filters={[
            {
              key: "orderProgress",
              label: "Filter Status Order Syarikah",
              value: orderProgressFilter,
              onChange: setOrderProgressFilter,
              options: [
                { value: "all", label: "Order Syarikah: Semua" },
                { value: "belum_diorder", label: "Belum Diorder" },
                ...TRANSPORTATION_ORDER_PROGRESS_STEPS.map((s) => ({
                  value: s.value,
                  label: s.label,
                })),
              ],
            },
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
          totalCount={transportationBookings.length}
          itemLabel="pemesanan transportasi"
        />

        {error ? (
          <div className="border border-[#e5e7eb] rounded-xl bg-white p-8 text-center">
            <p className="text-red-500 text-sm font-medium">
              Gagal memuat data pemesanan transportasi.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden border border-[#e5e7eb] rounded-xl bg-white shadow-none">
            <DataTable<TransportationBookingListItem>
              data={filteredBookings}
              columns={columns}
              loading={isLoading}
              itemLabel="pemesanan transportasi"
              emptyMessage={
                hasActiveFilters
                  ? "Tidak ada pemesanan transportasi yang sesuai filter."
                  : "Tidak ada pemesanan transportasi yang ditemukan."
              }
              noCard={true}
            />
          </div>
        )}
      </div>
    </PageLayout>
  );
}
