import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageLayout } from "@/components/layout/PageLayout";
import { useState, useEffect } from "react";
import { apiClient } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ListToolbar } from "@/components/ui/list-toolbar";
import { Pagination } from "@/components/ui/pagination";
import { authService } from "@/lib/auth";
import {
  ClipboardList,
  Loader2,
  Eye,
} from "lucide-react";

export const Route = createFileRoute("/agent-requests-admin")({
  beforeLoad: async () => {
    const isAuth = await authService.isAuthenticated();
    if (!isAuth) throw new Error("Unauthorized");
  },
  component: AdminAgentRequestsPage,
});

interface AdminAgentRequest {
  id: number;
  requestNumber: string;
  agentName: string;
  agentEmail: string;
  serviceType: string;
  status: string;
  title: string;
  totalAmount: string | null;
  currency: string;
  createdAt: string;
}

const serviceTypeLabels: Record<string, string> = {
  hotel: "Hotel",
  transportation: "Transportasi",
  muthowif: "Muthowif",
  visa: "Visa Umrah",
  siskopatuh: "Siskopatuh",
  custom_la: "Paket LA",
};

const statusConfig: Record<string, { label: string; class: string }> = {
  draft: { label: "Draft", class: "bg-gray-50 text-gray-600 border-gray-200/50" },
  submitted: { label: "Terkirim", class: "bg-blue-50 text-blue-700 border-blue-200/50" },
  need_more_info: { label: "Butuh Info", class: "bg-amber-50 text-amber-700 border-amber-200/50" },
  in_review: { label: "Diproses", class: "bg-indigo-50 text-indigo-700 border-indigo-200/50" },
  quoted: { label: "Penawaran", class: "bg-purple-50 text-purple-700 border-purple-200/50" },
  quote_revision_requested: { label: "Revisi", class: "bg-orange-50 text-orange-700 border-orange-200/50" },
  quote_accepted: { label: "Diterima", class: "bg-emerald-50 text-emerald-700 border-emerald-200/50" },
  invoiced: { label: "Invoice", class: "bg-cyan-50 text-cyan-700 border-cyan-200/50" },
  payment_uploaded: { label: "Verifikasi Bayar", class: "bg-yellow-50 text-yellow-700 border-yellow-200/50" },
  paid: { label: "Terbayar", class: "bg-green-50 text-green-700 border-green-200/50" },
  voucher_issued: { label: "Voucher", class: "bg-teal-50 text-teal-700 border-teal-200/50" },
  completed: { label: "Selesai", class: "bg-emerald-50 text-emerald-800 border-emerald-200/50" },
  cancelled: { label: "Batal", class: "bg-red-50 text-red-700 border-red-200/50" },
  rejected: { label: "Ditolak", class: "bg-red-50 text-red-600 border-red-200/50" },
};

const serviceTypeOptions = [
  { value: "", label: "Semua Layanan" },
  { value: "hotel", label: "Hotel" },
  { value: "transportation", label: "Transportasi" },
  { value: "muthowif", label: "Muthowif" },
  { value: "visa", label: "Visa Umrah" },
  { value: "siskopatuh", label: "Siskopatuh" },
  { value: "custom_la", label: "Paket LA" },
];

const statusOptions = [
  { value: "", label: "Semua Status" },
  { value: "submitted", label: "Terkirim (Baru)" },
  { value: "in_review", label: "Sedang Diproses" },
  { value: "quoted", label: "Menunggu Respon Agent" },
  { value: "quote_revision_requested", label: "Revisi Penawaran" },
  { value: "quote_accepted", label: "Penawaran Diterima" },
  { value: "payment_uploaded", label: "Menunggu Verifikasi Pembayaran" },
  { value: "paid", label: "Terbayar" },
  { value: "completed", label: "Selesai" },
];

function AdminAgentRequestsPage() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState<AdminAgentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterServiceType, setFilterServiceType] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    loadRequests();
  }, [filterStatus, filterServiceType]);

  const loadRequests = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (filterStatus) params.set("status", filterStatus);
      if (filterServiceType) params.set("serviceType", filterServiceType);
      const qs = params.toString() ? `?${params.toString()}` : "";

      const res = await apiClient.get<any>(`/api/agent-requests/admin/all${qs}`);
      if (res.success) {
        // Filter out drafts since admin shouldn't normally see them unless requested
        const nonDrafts = res.data.filter((r: any) => r.status !== 'draft');
        setRequests(nonDrafts);
      }
    } catch (error) {
      console.error("Failed to load requests:", error);
    } finally {
      setLoading(false);
    }
  };

  const filtered = requests.filter((req) => {
    if (!search) return true;
    const s = search.toLowerCase();
    return (
      req.requestNumber.toLowerCase().includes(s) ||
      req.title.toLowerCase().includes(s) ||
      (req.agentName || "").toLowerCase().includes(s) ||
      (req.agentEmail || "").toLowerCase().includes(s)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(1);
  }, [currentPage, totalPages]);

  const safePage = Math.min(currentPage, totalPages);
  const paginatedRequests = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const hasActiveFilters = Boolean(search.trim()) || Boolean(filterStatus) || Boolean(filterServiceType);
  const resetFilters = () => {
    setSearch("");
    setFilterStatus("");
    setFilterServiceType("");
    setCurrentPage(1);
  };

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  const formatCurrency = (amount: string | null, currency: string) => {
    if (!amount) return "-";
    return `${currency} ${Number(amount).toLocaleString("id-ID")}`;
  };

  return (
    <PageLayout
      title="Agent Requests"
      subtitle="Kelola permintaan layanan dari agent / reseller"
    >
      <div className="space-y-4">
        {/* Filters */}
        <ListToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setCurrentPage(1);
          }}
          searchPlaceholder="Cari nomor request, agent, email, atau judul..."
          filters={[
            {
              key: "serviceType",
              label: "Filter Layanan",
              value: filterServiceType,
              onChange: (val) => {
                setFilterServiceType(val);
                setCurrentPage(1);
              },
              options: serviceTypeOptions,
            },
            {
              key: "status",
              label: "Filter Status",
              value: filterStatus,
              onChange: (val) => {
                setFilterStatus(val);
                setCurrentPage(1);
              },
              options: statusOptions,
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
          filteredCount={filtered.length}
          totalCount={requests.length}
          itemLabel="agent request"
        />

        {/* Request List */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
          </div>
        ) : filtered.length === 0 ? (
          <Card className="p-12 border border-[#e5e7eb] rounded-lg shadow-none text-center">
            <ClipboardList className="h-12 w-12 text-gray-300 mx-auto mb-4" />
            <p className="text-sm font-medium text-gray-500">
              Tidak ada request ditemukan
            </p>
          </Card>
        ) : (
          <div className="border border-[#e5e7eb] rounded-lg overflow-hidden">
            <table className="w-full">
              <thead>
                <tr className="bg-[#f8f9fa] border-b border-[#e5e7eb]">
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3">No. Request</th>
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3">Agent</th>
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3">Layanan</th>
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3 hidden sm:table-cell">Judul</th>
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3">Status</th>
                  <th className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3 hidden lg:table-cell">Tanggal</th>
                  <th className="text-center text-[10px] font-bold text-gray-500 uppercase tracking-wider px-4 py-3 w-20">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e5e7eb]">
                {paginatedRequests.map((req) => {
                  const sc = statusConfig[req.status] || statusConfig.draft;
                  return (
                    <tr key={req.id} className="hover:bg-[#f8f9fa] transition-colors">
                      <td className="px-4 py-3">
                        <span className="text-xs font-bold text-[#111111] font-mono">{req.requestNumber}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col">
                          <span className="text-xs font-semibold text-[#111111]">{req.agentName || "Unknown"}</span>
                          <span className="text-[10px] text-gray-500">{req.agentEmail}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="text-[9px] font-semibold py-0 px-1.5 rounded shadow-none bg-[#f5f5f5] text-gray-700 border-gray-200/50">
                          {serviceTypeLabels[req.serviceType] || req.serviceType}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 hidden sm:table-cell">
                        <span className="text-xs text-gray-700 truncate block max-w-[200px]">{req.title}</span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none ${sc.class}`}>
                          {sc.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 hidden lg:table-cell">
                        <span className="text-xs text-gray-500">{formatDate(req.createdAt)}</span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate({ to: "/agent-request-admin-detail/$id", params: { id: req.id.toString() } })}
                          className="h-7 px-2 text-[10px] font-medium border-[#e5e7eb] hover:bg-gray-50 rounded-md"
                        >
                          <Eye className="h-3 w-3 mr-1" />
                          Detail
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pagination
              page={safePage}
              pageSize={pageSize}
              total={filtered.length}
              onPageChange={setCurrentPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize);
                setCurrentPage(1);
              }}
              itemLabel="agent request"
            />
          </div>
        )}
      </div>
    </PageLayout>
  );
}
