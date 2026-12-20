import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { useEffect, useMemo, useState } from "react";
import { Plus, Eye, Edit, FileText, Receipt, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ListToolbar } from "@/components/ui/list-toolbar";
import { Pagination } from "@/components/ui/pagination";
import { PageLayout } from "@/components/layout/PageLayout";
import { formatCurrency, formatDate } from "@/lib/utils";
import { authService } from "@/lib/auth";
import { useTransportationBookings } from "@/lib/queries/transportationBookings";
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

function TransportationBookingsPage() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const { data: transportationBookings = [], isLoading, error } = useTransportationBookings();

  const getStatusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case "pending":
        return "bg-amber-50 text-amber-700 border-amber-200/50";
      case "confirmed":
        return "bg-blue-50 text-blue-700 border-blue-200/50";
      case "completed":
        return "bg-emerald-50 text-emerald-700 border-emerald-200/50";
      case "cancelled":
        return "bg-red-50 text-red-700 border-red-200/50";
      default:
        return "bg-zinc-50 text-zinc-700 border-zinc-200/50";
    }
  };

  const filteredBookings = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return transportationBookings.filter((booking) => {
      const routeText = (booking.routes || [])
        .map((r) => `${r.originLocation} ${r.destinationLocation} ${r.vehicleType}`)
        .join(" ")
        .toLowerCase();
      const matchesSearch =
        !q ||
        booking.number.toLowerCase().includes(q) ||
        booking.customerName.toLowerCase().includes(q) ||
        (booking.customerPhone || "").toLowerCase().includes(q) ||
        routeText.includes(q);

      const matchesStatus = statusFilter === "all" || booking.status === statusFilter;
      const effectivePaymentStatus = booking.paymentStatus || "unpaid";
      const matchesPayment = paymentFilter === "all" || effectivePaymentStatus === paymentFilter;

      return matchesSearch && matchesStatus && matchesPayment;
    });
  }, [transportationBookings, searchTerm, statusFilter, paymentFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredBookings.length / pageSize));
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(1);
  }, [currentPage, totalPages]);

  const safePage = Math.min(currentPage, totalPages);
  const paginatedBookings = filteredBookings.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  const hasActiveFilters = Boolean(searchTerm.trim()) || statusFilter !== "all" || paymentFilter !== "all";
  const resetFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setPaymentFilter("all");
    setCurrentPage(1);
  };

  const actions = (
    <Button
      onClick={() => navigate({ to: "/create-transportation-booking" })}
      className="bg-[#111111] hover:bg-[#242424] text-white flex items-center space-x-2 h-9 px-4 rounded-md font-medium text-sm transition-colors border border-transparent shadow-sm"
    >
      <Plus className="h-4 w-4 mr-2" />
      Buat Pemesanan
    </Button>
  );

  return (
    <PageLayout
      title="Pemesanan Transportasi"
      subtitle="Kelola pemesanan layanan transportasi"
      actions={actions}
    >
      <div className="space-y-6">

        {/* Filters */}
        <ListToolbar
          searchValue={searchTerm}
          onSearchChange={(val) => {
            setSearchTerm(val);
            setCurrentPage(1);
          }}
          searchPlaceholder="Cari berdasarkan nomor booking, nama, telepon, atau rute..."
          filters={[
            {
              key: "status",
              label: "Filter Status",
              value: statusFilter,
              onChange: (val) => {
                setStatusFilter(val);
                setCurrentPage(1);
              },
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
              onChange: (val) => {
                setPaymentFilter(val);
                setCurrentPage(1);
              },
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

        {/* Bookings List */}
        <div className="space-y-4">
          {isLoading ? (
            <Card className="p-8 text-center border border-[#e5e7eb] rounded-xl bg-white shadow-none">
              <div className="flex items-center justify-center space-x-2">
                <Loader2 className="h-4 w-4 animate-spin text-zinc-950" />
                <p className="text-zinc-500 text-sm font-medium">Memuat data pemesanan transportasi...</p>
              </div>
            </Card>
          ) : error ? (
            <Card className="p-8 text-center border border-[#e5e7eb] rounded-xl bg-white shadow-none">
              <p className="text-red-500 text-sm font-medium">Gagal memuat data pemesanan transportasi.</p>
            </Card>
          ) : filteredBookings.length === 0 ? (
            <Card className="p-8 text-center border border-[#e5e7eb] rounded-xl bg-white shadow-none">
              <p className="text-zinc-400 text-sm italic">Tidak ada pemesanan transportasi yang ditemukan.</p>
            </Card>
          ) : (
            paginatedBookings.map((booking) => (
              <Card key={booking.id} className="p-6 border border-[#e5e7eb] rounded-xl shadow-none bg-white hover:border-[#111111] transition-all duration-200">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2.5 mb-3 flex-wrap gap-y-1">
                      <h3 className="text-base font-bold text-zinc-950 tracking-tight">
                        {booking.number}
                      </h3>
                      <Badge variant="outline" className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none capitalize ${getStatusColor(booking.status)}`}>
                        {booking.status}
                      </Badge>
                      {booking.paymentStatus && (
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none ${
                            booking.paymentStatus === 'paid'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : booking.paymentStatus === 'partial'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-zinc-50 text-zinc-600 border-zinc-200'
                          }`}
                        >
                          {booking.paymentStatus === 'paid' ? 'Lunas' : booking.paymentStatus === 'partial' ? 'Sebagian' : 'Belum Bayar'}
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                      <div>
                        <span className="font-bold text-zinc-700">Customer:</span> <span className="text-zinc-900 normal-case">{booking.customerName}</span>
                      </div>
                      <div>
                        <span className="font-bold text-zinc-700">Phone:</span> <span className="text-zinc-900 normal-case">{booking.customerPhone}</span>
                      </div>
                      <div>
                        <span className="font-bold text-zinc-700">Routes:</span> <span className="text-zinc-900 normal-case">{booking.routeCount} rute</span>
                      </div>
                    </div>

                    {booking.routes && booking.routes.length > 0 && (
                      <div className="mt-4 pt-3 border-t border-zinc-100/50 space-y-1.5">
                        {booking.routes.map((route, rIndex) => (
                          <div key={route.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-700 bg-zinc-50/60 border border-zinc-100 rounded-lg px-2.5 py-1.5 transition-colors hover:bg-zinc-50">
                            <span className="font-bold text-zinc-600 uppercase text-[9px] bg-zinc-200/50 px-1.5 py-0.5 rounded shrink-0">
                              Rute #{rIndex + 1}
                            </span>
                            <span className="font-semibold text-zinc-800">{route.originLocation}</span>
                            <span className="text-zinc-400 font-normal">→</span>
                            <span className="font-semibold text-zinc-800">{route.destinationLocation}</span>
                            <span className="text-zinc-400 font-normal">•</span>
                            <span className="text-[10px] bg-zinc-100 border border-zinc-200/40 text-zinc-700 font-bold px-2 py-0.5 rounded capitalize">
                              {route.vehicleType}
                            </span>
                            <span className="text-zinc-400 font-normal ml-auto shrink-0 text-[10px]">
                              {formatDate(route.pickupDateTime)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-between mt-4 pt-4 border-t border-zinc-100">
                      <div className="text-xs text-zinc-400 font-medium">
                        Created: {formatDate(booking.createdAt)}
                      </div>
                      <div className="text-right">
                        <div className="text-base font-bold text-zinc-950">
                          {formatCurrency(booking.totalAmount.toString(), booking.currency)}
                        </div>
                        {booking.paymentStatus === 'partial' && booking.paidAmount !== undefined && (
                          <div className="text-[11px] font-mono text-emerald-600 font-semibold">
                            Dibayar: {formatCurrency(booking.paidAmount, booking.currency)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2 sm:ml-4 self-end sm:self-center">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate({ to: `/transportation-booking-detail/${booking.id}` })}
                      className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-black rounded-md flex items-center justify-center transition-colors"
                      title="Lihat Detail"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate({ to: `/transportation-booking-edit/${booking.id}` })}
                      className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-black rounded-md flex items-center justify-center transition-colors"
                      title="Edit"
                    >
                      <Edit className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const toastId = toast.loading('Memproses invoice...');
                        try {
                          const res = await apiClient.post<any>(`/api/transportation/${booking.id}/invoice`, {});
                          const invoiceNumber = res?.number || res?.data?.number;
                          if (invoiceNumber) {
                            toast.success('Invoice berhasil digenerate!', { id: toastId });
                            window.open(`/api/transportation/invoice/${encodeURIComponent(invoiceNumber.trim())}`, '_blank');
                          } else {
                            toast.error('Gagal mendapatkan nomor invoice', { id: toastId });
                          }
                        } catch (error) {
                          console.error('Error generating invoice:', error);
                          const msg = error instanceof Error ? error.message : 'Gagal membuat/mengunduh invoice';
                          toast.error(msg, { id: toastId });
                        }
                      }}
                      className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-black rounded-md flex items-center justify-center transition-colors"
                      title="Unduh Invoice"
                    >
                      <FileText className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const toastId = toast.loading('Memproses kwitansi...');
                        try {
                          const res = await apiClient.post<any>(`/api/transportation/${booking.id}/receipt`, {});
                          const receiptNumber = res?.number || res?.data?.number;
                          if (receiptNumber) {
                            toast.success('Kwitansi berhasil digenerate!', { id: toastId });
                            window.open(`/api/transportation/receipt/${encodeURIComponent(receiptNumber.trim())}`, '_blank');
                          } else {
                            toast.error('Gagal mendapatkan nomor kwitansi', { id: toastId });
                          }
                        } catch (error) {
                          console.error('Error generating receipt:', error);
                          const msg = error instanceof Error ? error.message : 'Gagal membuat/mengunduh kwitansi';
                          toast.error(msg, { id: toastId });
                        }
                      }}
                      className="h-8 w-8 p-0 border-[#e5e7eb] text-zinc-700 hover:bg-zinc-50 hover:text-black rounded-md flex items-center justify-center transition-colors"
                      title="Unduh Kwitansi"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>

        {!isLoading && !error && filteredBookings.length > 0 && (
          <div className="border border-[#e5e7eb] rounded-xl overflow-hidden bg-white">
            <Pagination
              page={safePage}
              pageSize={pageSize}
              total={filteredBookings.length}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize);
                setCurrentPage(1);
              }}
              itemLabel="pemesanan transportasi"
              className="border-t-0"
            />
          </div>
        )}
      </div>
    </PageLayout>
  );
}