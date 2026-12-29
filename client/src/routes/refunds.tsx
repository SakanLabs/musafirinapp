import { useMemo, useState } from "react"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { toast } from "sonner"
import { PageLayout } from "@/components/layout/PageLayout"
import { DataTable, type Column } from "@/components/ui/data-table"
import { ListToolbar } from "@/components/ui/list-toolbar"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Modal } from "@/components/ui/modal"
import { ClientSearchCombobox } from "@/components/clients/ClientSearchCombobox"
import { OrderReferenceCombobox } from "@/components/refunds/OrderReferenceCombobox"
import {
  Plus,
  RotateCcw,
  ArrowUpRight,
  ArrowDownLeft,
  CheckCircle2,
  XCircle,
  Clock,
  Trash2,
  Eye,
  Loader2,
  Wallet,
  History,
} from "lucide-react"
import { authService } from "@/lib/auth"
import { formatCurrency, formatDate } from "@/lib/utils"
import { useClients } from "@/lib/queries/clients"
import {
  useRefunds,
  useRefundReferences,
  useVendorDeposits,
  useUseVendorDeposit,
  useCreateRefund,
  useUpdateRefund,
  useDeleteRefund,
  type RefundRecord,
  type RefundReferenceOption,
  type VendorDepositAccount,
  type RefundDirection,
  type RefundServiceType,
  type RefundMethod,
  type VendorRefundStatus,
} from "@/lib/queries/refunds"

export const Route = createFileRoute("/refunds")({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated()
    if (!isAuthenticated) {
      throw redirect({ to: "/login" })
    }
    const hasAccess = await authService.isAdminOrFinance()
    if (!hasAccess) {
      throw redirect({ to: "/dashboard" })
    }
  },
  component: RefundsPage,
})

const SERVICE_TYPE_LABELS: Record<RefundServiceType, string> = {
  hotel: "Hotel",
  transportation: "Transportasi",
  service_order: "Visa / SISKOPATUH",
  muthowif: "Muthowif",
  custom_la: "Custom LA",
  manual_invoice: "Invoice Manual / Merge",
  other: "Lainnya",
}

const METHOD_LABELS: Record<RefundMethod, string> = {
  deposit: "Saldo Deposit Client",
  bank_transfer: "Transfer Bank",
  cash: "Cash / Tunai",
  vendor_credit: "Saldo Deposit di Vendor",
}

function getStatusBadge(status: string) {
  switch (status) {
    case "requested":
      return { label: "Diajukan", cls: "bg-amber-50 text-amber-700 border-amber-200" }
    case "approved":
      return { label: "Disetujui", cls: "bg-sky-50 text-sky-700 border-sky-200" }
    case "completed":
      return { label: "Selesai", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" }
    case "rejected":
      return { label: "Ditolak", cls: "bg-rose-50 text-rose-700 border-rose-200" }
    default:
      return { label: status, cls: "bg-zinc-100 text-zinc-700 border-zinc-200" }
  }
}

function getVendorStatusBadge(status: string) {
  switch (status) {
    case "pending":
      return { label: "Menunggu Vendor", cls: "bg-amber-50 text-amber-700 border-amber-200" }
    case "received":
      return { label: "Dana Vendor Masuk", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" }
    default:
      return { label: "-", cls: "bg-zinc-50 text-zinc-400 border-zinc-200" }
  }
}

function RefundsPage() {
  const { data: refunds = [], isLoading } = useRefunds()
  const { data: vendorDeposits = [], isLoading: isLoadingVendorDeposits } = useVendorDeposits()
  const { data: clients = [] } = useClients()
  const createRefund = useCreateRefund()
  const updateRefund = useUpdateRefund()
  const deleteRefund = useDeleteRefund()
  const useVendorDeposit = useUseVendorDeposit()

  // Active tab
  const [activeTab, setActiveTab] = useState<"refunds" | "vendor_deposits">("refunds")
  const [vendorSearch, setVendorSearch] = useState("")
  const [useDepositAccount, setUseDepositAccount] = useState<VendorDepositAccount | null>(null)
  const [useDepositAmount, setUseDepositAmount] = useState("")
  const [useDepositRef, setUseDepositRef] = useState("")
  const [useDepositDesc, setUseDepositDesc] = useState("")
  const [historyAccount, setHistoryAccount] = useState<VendorDepositAccount | null>(null)

  // Search & filters
  const [searchQuery, setSearchQuery] = useState("")
  const [directionFilter, setDirectionFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  const [vendorStatusFilter, setVendorStatusFilter] = useState("all")

  // Create modal state
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [direction, setDirection] = useState<RefundDirection>("to_customer")
  const [serviceType, setServiceType] = useState<RefundServiceType>("hotel")
  const [referenceId, setReferenceId] = useState<number | undefined>(undefined)
  const [referenceNumber, setReferenceNumber] = useState("")
  const [selectedClientId, setSelectedClientId] = useState("")

  const { data: referenceOptions = [], isLoading: isLoadingReferences } = useRefundReferences(
    serviceType,
    isCreateOpen && serviceType !== "other"
  )
  const [agentName, setAgentName] = useState("")
  const [guestName, setGuestName] = useState("")
  const [vendorName, setVendorName] = useState("")
  const [refundType, setRefundType] = useState<"full" | "partial">("full")
  const [reason, setReason] = useState("")
  const [originalPaidAmount, setOriginalPaidAmount] = useState("")
  const [deductionAmount, setDeductionAmount] = useState("0")
  const [refundAmountOverride, setRefundAmountOverride] = useState("")
  const [currency, setCurrency] = useState("SAR")
  const [exchangeRate, setExchangeRate] = useState("")
  const [method, setMethod] = useState<RefundMethod>("bank_transfer")
  const [bankName, setBankName] = useState("")
  const [bankAccountNumber, setBankAccountNumber] = useState("")
  const [bankAccountName, setBankAccountName] = useState("")
  const [transferReference, setTransferReference] = useState("")
  const [vendorRefundStatus, setVendorRefundStatus] = useState<VendorRefundStatus>("not_applicable")
  const [vendorRefundAmount, setVendorRefundAmount] = useState("")
  const [notes, setNotes] = useState("")

  // Detail / Process modal state
  const [activeRefund, setActiveRefund] = useState<RefundRecord | null>(null)
  const [processTransferRef, setProcessTransferRef] = useState("")
  const [processExchangeRate, setProcessExchangeRate] = useState("")
  const [processVendorStatus, setProcessVendorStatus] = useState<VendorRefundStatus>("not_applicable")
  const [processNotes, setProcessNotes] = useState("")

  const computedNetRefund = useMemo(() => {
    if (refundAmountOverride !== "") {
      return Math.max(0, parseFloat(refundAmountOverride) || 0)
    }
    const paid = parseFloat(originalPaidAmount) || 0
    const ded = parseFloat(deductionAmount) || 0
    return Math.max(0, Number((paid - ded).toFixed(2)))
  }, [originalPaidAmount, deductionAmount, refundAmountOverride])

  const computedIdrAmount = useMemo(() => {
    const rate = parseFloat(exchangeRate) || 0
    if (rate <= 0 || currency === "IDR") return null
    return Math.round(computedNetRefund * rate)
  }, [computedNetRefund, exchangeRate, currency])

  const filteredRefunds = useMemo(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return refunds.filter((r) => {
      const haystack = [
        r.number || "",
        r.referenceNumber || "",
        r.agentName || "",
        r.clientName || "",
        r.guestName || "",
        r.vendorName || "",
        r.reason || "",
        r.transferReference || "",
        SERVICE_TYPE_LABELS[r.serviceType] || r.serviceType,
      ]
        .join(" ")
        .toLowerCase()

      const matchesSearch = tokens.length === 0 || tokens.every((t) => haystack.includes(t))
      const matchesDirection = directionFilter === "all" || r.direction === directionFilter
      const matchesStatus = statusFilter === "all" || r.status === statusFilter
      const matchesVendor = vendorStatusFilter === "all" || r.vendorRefundStatus === vendorStatusFilter
      return matchesSearch && matchesDirection && matchesStatus && matchesVendor
    })
  }, [refunds, searchQuery, directionFilter, statusFilter, vendorStatusFilter])

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    directionFilter !== "all" ||
    statusFilter !== "all" ||
    vendorStatusFilter !== "all"

  const resetFilters = () => {
    setSearchQuery("")
    setDirectionFilter("all")
    setStatusFilter("all")
    setVendorStatusFilter("all")
  }

  const resetCreateForm = () => {
    setDirection("to_customer")
    setServiceType("hotel")
    setReferenceId(undefined)
    setReferenceNumber("")
    setSelectedClientId("")
    setAgentName("")
    setGuestName("")
    setVendorName("")
    setRefundType("full")
    setReason("")
    setOriginalPaidAmount("")
    setDeductionAmount("0")
    setRefundAmountOverride("")
    setCurrency("SAR")
    setExchangeRate("")
    setMethod("bank_transfer")
    setBankName("")
    setBankAccountNumber("")
    setBankAccountName("")
    setTransferReference("")
    setVendorRefundStatus("not_applicable")
    setVendorRefundAmount("")
    setNotes("")
  }

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId)
    const found = clients.find((c) => String(c.id) === clientId)
    if (found) {
      setAgentName(found.name)
      if (!guestName) setGuestName(found.name)
    } else {
      setAgentName("")
    }
  }

  const handleSelectReference = (opt: RefundReferenceOption | null) => {
    if (!opt) {
      setReferenceId(undefined)
      setReferenceNumber("")
      return
    }
    setReferenceId(opt.id)
    setReferenceNumber(opt.referenceNumber)
    // Auto-fill Client/Agen & Nama Tamu from invoice/order (remains editable)
    setSelectedClientId(opt.clientId ? String(opt.clientId) : "")
    setAgentName(opt.agentName || "")
    setGuestName(opt.guestName || opt.agentName || "")
    if (opt.vendorName) {
      setVendorName(opt.vendorName)
    }
    // Follow invoice currency automatically
    const nextCurrency = (opt.currency || "SAR").toUpperCase()
    setCurrency(nextCurrency)
    if (nextCurrency === "IDR") {
      setExchangeRate("")
    } else if (opt.exchangeRate && opt.exchangeRate > 0) {
      setExchangeRate(String(opt.exchangeRate))
    }
    const baseAmount = opt.paidAmount > 0 ? opt.paidAmount : opt.totalAmount
    if (baseAmount > 0) {
      setOriginalPaidAmount(String(baseAmount))
      setRefundAmountOverride("")
    }
  }

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason.trim()) {
      toast.error("Alasan refund wajib diisi")
      return
    }
    if (direction === "to_customer" && !guestName.trim()) {
      toast.error("Nama tamu wajib diisi")
      return
    }
    if (direction === "from_vendor" && !vendorName.trim()) {
      toast.error("Nama vendor / hotel / syarikah wajib diisi")
      return
    }
    if (computedNetRefund <= 0) {
      toast.error("Nominal refund bersih harus lebih dari 0")
      return
    }

    try {
      const res = await createRefund.mutateAsync({
        direction,
        serviceType,
        referenceId,
        referenceNumber: referenceNumber.trim() || undefined,
        clientId: selectedClientId ? Number(selectedClientId) : null,
        agentName: agentName.trim() || undefined,
        guestName: guestName.trim() || vendorName.trim(),
        vendorName: vendorName.trim() || undefined,
        refundType,
        reason: reason.trim(),
        originalPaidAmount: parseFloat(originalPaidAmount) || computedNetRefund,
        deductionAmount: parseFloat(deductionAmount) || 0,
        refundAmount: computedNetRefund,
        currency,
        exchangeRate: exchangeRate ? parseFloat(exchangeRate) : undefined,
        idrAmount: computedIdrAmount ?? undefined,
        method,
        bankName: bankName.trim() || undefined,
        bankAccountNumber: bankAccountNumber.trim() || undefined,
        bankAccountName: bankAccountName.trim() || undefined,
        transferReference: transferReference.trim() || undefined,
        vendorRefundStatus: direction === "from_vendor" ? "pending" : vendorRefundStatus,
        vendorRefundAmount: vendorRefundAmount ? parseFloat(vendorRefundAmount) : undefined,
        notes: notes.trim() || undefined,
      })
      toast.success(res.message || "Pengajuan refund berhasil dibuat")
      resetCreateForm()
      setIsCreateOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal membuat pengajuan refund")
    }
  }

  const openProcessModal = (r: RefundRecord) => {
    setActiveRefund(r)
    setProcessTransferRef(r.transferReference || "")
    setProcessExchangeRate(r.exchangeRate || "")
    setProcessVendorStatus(r.vendorRefundStatus || "not_applicable")
    setProcessNotes(r.notes || "")
  }

  const handleUpdateStatus = async (
    nextStatus?: RefundRecord["status"],
    customVendorStatus?: VendorRefundStatus
  ) => {
    if (!activeRefund) return
    try {
      await updateRefund.mutateAsync({
        id: activeRefund.id,
        status: nextStatus || activeRefund.status,
        vendorRefundStatus: customVendorStatus || processVendorStatus,
        transferReference: processTransferRef.trim() || undefined,
        exchangeRate: processExchangeRate ? parseFloat(processExchangeRate) : undefined,
        notes: processNotes.trim() || undefined,
      })
      toast.success("Data refund berhasil diperbarui")
      setActiveRefund(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memperbarui refund")
    }
  }

  const handleDelete = async (r: RefundRecord) => {
    if (!window.confirm(`Hapus pengajuan refund ${r.number}?`)) return
    try {
      await deleteRefund.mutateAsync(r.id)
      toast.success(`Refund ${r.number} dihapus`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus refund")
    }
  }

  const handleUseVendorDepositSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!useDepositAccount) return
    const amt = parseFloat(useDepositAmount)
    if (isNaN(amt) || amt <= 0) {
      toast.error("Nominal pemakaian harus lebih dari 0")
      return
    }
    if (!useDepositDesc.trim()) {
      toast.error("Keterangan pemakaian saldo wajib diisi")
      return
    }
    try {
      await useVendorDeposit.mutateAsync({
        id: useDepositAccount.id,
        amount: amt,
        referenceNumber: useDepositRef.trim() || undefined,
        description: useDepositDesc.trim(),
      })
      toast.success("Pemakaian saldo deposit vendor berhasil dicatat")
      setUseDepositAccount(null)
      setUseDepositAmount("")
      setUseDepositRef("")
      setUseDepositDesc("")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mencatat pemakaian saldo")
    }
  }

  const activeVendorDepositCount = vendorDeposits.filter(
    (v) => (parseFloat(v.currentBalance || "0") || 0) > 0
  ).length

  const filteredVendorDeposits = useMemo(() => {
    const q = vendorSearch.trim().toLowerCase()
    if (!q) return vendorDeposits
    return vendorDeposits.filter((v) =>
      `${v.vendorName} ${v.vendorType} ${v.currency}`.toLowerCase().includes(q)
    )
  }, [vendorDeposits, vendorSearch])

  // Summary counters
  const pendingCount = refunds.filter((r) => r.status === "requested" || r.status === "approved").length
  const completedToCustomerCount = refunds.filter(
    (r) => r.direction === "to_customer" && r.status === "completed"
  ).length
  const completedFromVendorCount = refunds.filter(
    (r) => r.direction === "from_vendor" && r.status === "completed"
  ).length
  const pendingVendorCount = refunds.filter((r) => r.vendorRefundStatus === "pending").length

  const columns: Column<RefundRecord>[] = [
    {
      key: "number",
      header: "No. Refund",
      sortable: true,
      width: "w-40",
      render: (r) => (
        <div>
          <div className="font-mono text-xs font-bold text-[#111111]">{r.number}</div>
          <div className="text-[10px] text-zinc-400 mt-0.5">{formatDate(r.createdAt)}</div>
        </div>
      ),
    },
    {
      key: "direction",
      header: "Arah",
      width: "w-36",
      render: (r) =>
        r.direction === "from_vendor" ? (
          <Badge
            variant="outline"
            className="text-[10px] font-semibold py-0.5 px-2 bg-emerald-50 text-emerald-700 border-emerald-200 shadow-none inline-flex items-center gap-1"
          >
            <ArrowDownLeft className="h-3 w-3" />
            <span>Dari Vendor</span>
          </Badge>
        ) : (
          <Badge
            variant="outline"
            className="text-[10px] font-semibold py-0.5 px-2 bg-rose-50 text-rose-700 border-rose-200 shadow-none inline-flex items-center gap-1"
          >
            <ArrowUpRight className="h-3 w-3" />
            <span>Ke Customer</span>
          </Badge>
        ),
    },
    {
      key: "referenceNumber",
      header: "Order / Layanan",
      render: (r) => (
        <div>
          <div className="font-mono text-xs font-semibold text-zinc-900">
            {r.referenceNumber || "-"}
          </div>
          <div className="text-[11px] text-zinc-500">
            {SERVICE_TYPE_LABELS[r.serviceType] || r.serviceType} ·{" "}
            <span className="capitalize">{r.refundType}</span>
          </div>
        </div>
      ),
    },
    {
      key: "agentName",
      header: "Agen",
      render: (r) => {
        const agent = (r.agentName || r.clientName || "").trim()
        const guest = (r.guestName || "").trim()
        const showAgent = Boolean(agent && guest && agent.toLowerCase() !== guest.toLowerCase())
        if (!showAgent) return <span className="text-xs text-zinc-400">-</span>
        return (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/70">
            {agent}
          </span>
        )
      },
    },
    {
      key: "guestName",
      header: "Tamu / Vendor",
      render: (r) => (
        <div>
          <div className="font-semibold text-zinc-900 text-xs">{r.guestName}</div>
          {r.vendorName && (
            <div className="text-[11px] text-zinc-500 mt-0.5">Vendor: {r.vendorName}</div>
          )}
        </div>
      ),
    },
    {
      key: "refundAmount",
      header: "Nominal Refund",
      sortable: true,
      render: (r) => (
        <div>
          <div className="font-mono text-xs font-bold text-[#111111]">
            {formatCurrency(r.refundAmount, r.currency)}
          </div>
          {parseFloat(r.deductionAmount || "0") > 0 && (
            <div className="text-[10px] text-zinc-400">
              Potongan: {formatCurrency(r.deductionAmount, r.currency)}
            </div>
          )}
          {r.idrAmount && (
            <div className="text-[10px] font-mono text-blue-600 font-semibold">
              Rp {Number(r.idrAmount).toLocaleString("id-ID")}
            </div>
          )}
        </div>
      ),
    },
    {
      key: "method",
      header: "Metode",
      render: (r) => (
        <div>
          <div className="text-xs font-medium text-zinc-700">
            {METHOD_LABELS[r.method] || r.method}
          </div>
          {r.meta?.depositCredited && (
            <div className="text-[10px] text-emerald-600 font-semibold">Masuk saldo deposit</div>
          )}
          {r.meta?.vendorDepositCredited && (
            <div className="text-[10px] text-emerald-600 font-semibold">Masuk saldo di vendor</div>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      sortable: true,
      render: (r) => {
        const sb = getStatusBadge(r.status)
        const vb = getVendorStatusBadge(r.vendorRefundStatus)
        return (
          <div className="space-y-1">
            <Badge
              variant="outline"
              className={`text-[10px] font-semibold py-0.5 px-2 rounded-md shadow-none ${sb.cls}`}
            >
              {sb.label}
            </Badge>
            {r.vendorRefundStatus !== "not_applicable" && (
              <div>
                <Badge
                  variant="outline"
                  className={`text-[9px] font-semibold py-0 px-1.5 rounded shadow-none ${vb.cls}`}
                >
                  {vb.label}
                </Badge>
              </div>
            )}
          </div>
        )
      },
    },
    {
      key: "actions",
      header: "Aksi",
      width: "w-32",
      render: (r) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => openProcessModal(r)}
            className="h-8 px-2.5 border-[#e5e7eb] text-xs font-medium hover:bg-gray-50 text-[#111111] flex items-center gap-1 rounded-md"
          >
            <Eye className="h-3.5 w-3.5 text-gray-500" />
            <span>Proses</span>
          </Button>
          {r.status !== "completed" && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => handleDelete(r)}
              disabled={deleteRefund.isPending}
              title="Hapus Pengajuan"
              className="h-8 w-8 p-0 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ),
    },
  ]

  return (
    <PageLayout
      title="Refund Management"
      subtitle="Kelola pengajuan & pencairan refund ke customer/agen maupun dana kembali dari vendor/syarikah"
      actions={
        <Button
          onClick={() => setIsCreateOpen(true)}
          className="bg-[#111111] hover:bg-[#242424] text-white flex items-center space-x-2 h-9 px-4 rounded-md font-medium text-sm transition-colors border border-transparent shadow-sm"
        >
          <Plus className="h-4 w-4 mr-2" />
          <span>Buat Refund</span>
        </Button>
      }
    >
      <div className="space-y-4">
        {/* Tab Switcher */}
        <div className="inline-flex items-center p-1 bg-zinc-100 border border-[#e5e7eb] rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab("refunds")}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
              activeTab === "refunds"
                ? "bg-white text-[#111111] shadow-xs"
                : "text-zinc-500 hover:text-zinc-800"
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Daftar Refund</span>
            <span className="ml-1 px-1.5 py-0.5 rounded bg-zinc-100 text-[10px] font-mono text-zinc-600">
              {refunds.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("vendor_deposits")}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all flex items-center gap-1.5 ${
              activeTab === "vendor_deposits"
                ? "bg-white text-[#111111] shadow-xs"
                : "text-zinc-500 hover:text-zinc-800"
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            <span>Saldo Deposit di Vendor</span>
            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-50 text-[10px] font-mono text-emerald-700 border border-emerald-200/70">
              {activeVendorDepositCount}
            </span>
          </button>
        </div>

        {activeTab === "vendor_deposits" ? (
          <div className="space-y-4">
            <ListToolbar
              searchValue={vendorSearch}
              onSearchChange={setVendorSearch}
              searchPlaceholder="Cari nama hotel, syarikah, atau vendor..."
              filters={[]}
              hasActiveFilters={Boolean(vendorSearch.trim())}
              onReset={() => setVendorSearch("")}
              filteredCount={filteredVendorDeposits.length}
              totalCount={vendorDeposits.length}
              itemLabel="akun saldo vendor"
            />

            <div className="border border-[#e5e7eb] rounded-xl bg-white overflow-hidden">
              {isLoadingVendorDeposits ? (
                <div className="py-12 flex items-center justify-center text-xs text-zinc-400 gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Memuat saldo deposit di vendor...</span>
                </div>
              ) : filteredVendorDeposits.length === 0 ? (
                <div className="py-12 px-6 text-center">
                  <Wallet className="h-8 w-8 text-zinc-300 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-zinc-700">
                    Belum ada saldo deposit di vendor
                  </p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Saldo otomatis tercatat saat refund dari vendor dengan metode "Saldo Deposit di Vendor" ditandai Selesai.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-100">
                  {filteredVendorDeposits.map((acc) => {
                    const balanceNum = parseFloat(acc.currentBalance || "0") || 0
                    return (
                      <div
                        key={acc.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-zinc-900">
                              {acc.vendorName}
                            </span>
                            <Badge
                              variant="outline"
                              className="text-[10px] capitalize bg-zinc-50 text-zinc-600 border-zinc-200 shadow-none"
                            >
                              {SERVICE_TYPE_LABELS[acc.vendorType as RefundServiceType] ||
                                acc.vendorType}
                            </Badge>
                            <Badge
                              variant="outline"
                              className="text-[10px] font-mono bg-blue-50 text-blue-700 border-blue-200 shadow-none"
                            >
                              {acc.currency}
                            </Badge>
                          </div>
                          <div className="text-xs text-zinc-500 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                            <span>
                              Total Masuk:{" "}
                              <strong className="font-mono text-zinc-700">
                                {formatCurrency(acc.totalCredited, acc.currency)}
                              </strong>
                            </span>
                            <span>
                              Terpakai:{" "}
                              <strong className="font-mono text-zinc-700">
                                {formatCurrency(acc.totalUsed, acc.currency)}
                              </strong>
                            </span>
                            {acc.lastTransactionAt && (
                              <span>Update: {formatDate(acc.lastTransactionAt)}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="text-[10px] uppercase tracking-wider font-bold text-zinc-400">
                              Sisa Saldo Tersedia
                            </div>
                            <div
                              className={`font-mono text-base font-bold ${
                                balanceNum > 0 ? "text-emerald-700" : "text-zinc-400"
                              }`}
                            >
                              {formatCurrency(acc.currentBalance, acc.currency)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setHistoryAccount(acc)}
                              className="h-8 px-2.5 text-xs border-[#e5e7eb]"
                            >
                              <History className="h-3.5 w-3.5 mr-1 text-zinc-500" />
                              Riwayat
                            </Button>
                            {balanceNum > 0 && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setUseDepositAccount(acc)
                                  setUseDepositAmount("")
                                  setUseDepositRef("")
                                  setUseDepositDesc("")
                                }}
                                className="h-8 px-3 text-xs bg-[#111111] hover:bg-[#242424] text-white"
                              >
                                Pakai Saldo
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="border border-[#e5e7eb] rounded-xl bg-white p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                Menunggu Proses
              </p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{pendingCount}</p>
            </div>
            <Clock className="h-5 w-5 text-amber-500" />
          </div>
          <div className="border border-[#e5e7eb] rounded-xl bg-white p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                Refund ke Customer (Selesai)
              </p>
              <p className="text-2xl font-bold text-zinc-900 mt-1">{completedToCustomerCount}</p>
            </div>
            <ArrowUpRight className="h-5 w-5 text-rose-500" />
          </div>
          <div className="border border-[#e5e7eb] rounded-xl bg-white p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                Refund dari Vendor (Masuk)
              </p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">{completedFromVendorCount}</p>
            </div>
            <ArrowDownLeft className="h-5 w-5 text-emerald-500" />
          </div>
          <div className="border border-[#e5e7eb] rounded-xl bg-white p-4 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">
                Menunggu Dana Vendor
              </p>
              <p className="text-2xl font-bold text-sky-600 mt-1">{pendingVendorCount}</p>
            </div>
            <RotateCcw className="h-5 w-5 text-sky-500" />
          </div>
        </div>

        {/* Search & Filter Toolbar */}
        <ListToolbar
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Cari no. refund, kode order/invoice, nama agen, nama tamu, atau vendor..."
          filters={[
            {
              key: "direction",
              label: "Filter Arah Refund",
              value: directionFilter,
              onChange: setDirectionFilter,
              options: [
                { value: "all", label: "Arah: Semua" },
                { value: "to_customer", label: "Ke Customer / Agen" },
                { value: "from_vendor", label: "Dari Vendor / Syarikah" },
              ],
            },
            {
              key: "status",
              label: "Filter Status",
              value: statusFilter,
              onChange: setStatusFilter,
              options: [
                { value: "all", label: "Status: Semua" },
                { value: "requested", label: "Diajukan" },
                { value: "approved", label: "Disetujui" },
                { value: "completed", label: "Selesai" },
                { value: "rejected", label: "Ditolak" },
              ],
            },
            {
              key: "vendorStatus",
              label: "Filter Dana Vendor",
              value: vendorStatusFilter,
              onChange: setVendorStatusFilter,
              options: [
                { value: "all", label: "Dana Vendor: Semua" },
                { value: "pending", label: "Menunggu Vendor" },
                { value: "received", label: "Dana Vendor Masuk" },
              ],
            },
          ]}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
          filteredCount={filteredRefunds.length}
          totalCount={refunds.length}
          itemLabel="data refund"
        />

        {/* Table */}
        <div className="overflow-hidden border border-[#e5e7eb] rounded-xl bg-white shadow-none">
          <DataTable<RefundRecord>
            data={filteredRefunds}
            columns={columns}
            loading={isLoading}
            itemLabel="data refund"
            emptyMessage={
              hasActiveFilters
                ? "Tidak ada data refund yang sesuai filter."
                : "Belum ada catatan refund."
            }
            noCard={true}
          />
        </div>
          </>
        )}
      </div>

      {/* Create Refund Modal */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Buat Pengajuan Refund"
        size="xl"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {/* Direction Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setDirection("to_customer")
                if (method === "vendor_credit") setMethod("bank_transfer")
                setVendorRefundStatus("not_applicable")
              }}
              className={`p-3 rounded-lg border text-left transition-all ${
                direction === "to_customer"
                  ? "border-[#111111] bg-zinc-900 text-white"
                  : "border-[#e5e7eb] bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <ArrowUpRight className="h-4 w-4" />
                <span>Refund ke Customer / Agen</span>
              </div>
              <p
                className={`text-[11px] mt-0.5 ${
                  direction === "to_customer" ? "text-zinc-300" : "text-zinc-500"
                }`}
              >
                Kita mengembalikan dana ke customer atau masuk saldo deposit agen.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setDirection("from_vendor")
                setMethod("vendor_credit")
                setVendorRefundStatus("pending")
              }}
              className={`p-3 rounded-lg border text-left transition-all ${
                direction === "from_vendor"
                  ? "border-[#111111] bg-zinc-900 text-white"
                  : "border-[#e5e7eb] bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <ArrowDownLeft className="h-4 w-4" />
                <span>Refund dari Vendor / Syarikah</span>
              </div>
              <p
                className={`text-[11px] mt-0.5 ${
                  direction === "from_vendor" ? "text-zinc-300" : "text-zinc-500"
                }`}
              >
                Dana pengembalian dari hotel/syarikah (otomatis bisa masuk Saldo Deposit di Vendor).
              </p>
            </button>
          </div>

          {/* Order Reference & Service Type */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label className="text-xs font-semibold text-zinc-700">Jenis Layanan</Label>
              <select
                value={serviceType}
                onChange={(e) => {
                  setServiceType(e.target.value as RefundServiceType)
                  setReferenceId(undefined)
                  setReferenceNumber("")
                }}
                className="mt-1 w-full h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs text-zinc-800"
              >
                {Object.entries(SERVICE_TYPE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <Label className="text-xs font-semibold text-zinc-700">No. Order / Invoice</Label>
              <div className="mt-1 min-w-0">
                {serviceType === "other" ? (
                  <Input
                    value={referenceNumber}
                    onChange={(e) => {
                      setReferenceId(undefined)
                      setReferenceNumber(e.target.value)
                    }}
                    placeholder="Ketik No. Order / Invoice..."
                    className="h-9 text-xs font-mono"
                  />
                ) : (
                  <OrderReferenceCombobox
                    options={referenceOptions}
                    selectedValue={referenceNumber}
                    onSelect={handleSelectReference}
                    isLoading={isLoadingReferences}
                    placeholder="Pilih & cari No. Order / Invoice..."
                  />
                )}
              </div>
            </div>
            <div>
              <Label className="text-xs font-semibold text-zinc-700">Tipe Refund</Label>
              <select
                value={refundType}
                onChange={(e) => setRefundType(e.target.value as "full" | "partial")}
                className="mt-1 w-full h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs text-zinc-800"
              >
                <option value="full">Full Refund (Batal Total)</option>
                <option value="partial">Partial Refund (Sebagian)</option>
              </select>
            </div>
          </div>

          {/* Client/Agent, Guest, Vendor */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="min-w-0">
              <Label className="text-xs font-semibold text-zinc-700">
                Client / Agen {direction === "to_customer" && method === "deposit" ? "*" : "(Opsional)"}
              </Label>
              <div className="mt-1 flex min-w-0">
                <ClientSearchCombobox
                  clients={clients}
                  selectedClientId={selectedClientId}
                  onSelectClient={handleSelectClient}
                  placeholder="Pilih client / agen..."
                  className="w-full min-w-0"
                />
              </div>
            </div>
            <div className="min-w-0">
              <Label className="text-xs font-semibold text-zinc-700">
                Nama Tamu {direction === "to_customer" ? "*" : "(Opsional)"}
              </Label>
              <Input
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Nama tamu / jamaah"
                className="mt-1 h-9 text-xs"
                required={direction === "to_customer"}
              />
            </div>
            <div>
              <Label className="text-xs font-semibold text-zinc-700">
                Nama Vendor / Hotel / Syarikah {direction === "from_vendor" ? "*" : "(Opsional)"}
              </Label>
              <Input
                value={vendorName}
                onChange={(e) => setVendorName(e.target.value)}
                placeholder="Contoh: Hotel Pullman / Syarikah X"
                className="mt-1 h-9 text-xs"
                required={direction === "from_vendor"}
              />
            </div>
          </div>

          {/* Amounts */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <Label className="text-[11px] font-semibold text-zinc-700">Mata Uang</Label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="mt-1 w-full h-9 px-2.5 border border-[#e5e7eb] rounded-md bg-white text-xs font-semibold"
                >
                  <option value="SAR">SAR</option>
                  <option value="USD">USD</option>
                  <option value="IDR">IDR</option>
                </select>
              </div>
              <div>
                <Label className="text-[11px] font-semibold text-zinc-700">Total Sudah Dibayar</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={originalPaidAmount}
                  onChange={(e) => {
                    setOriginalPaidAmount(e.target.value)
                    setRefundAmountOverride("")
                  }}
                  placeholder="0.00"
                  className="mt-1 h-9 text-xs bg-white font-mono"
                />
              </div>
              <div>
                <Label className="text-[11px] font-semibold text-zinc-700">Potongan / Cancel Fee</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={deductionAmount}
                  onChange={(e) => {
                    setDeductionAmount(e.target.value)
                    setRefundAmountOverride("")
                  }}
                  placeholder="0.00"
                  className="mt-1 h-9 text-xs bg-white font-mono"
                />
              </div>
              <div>
                <Label className="text-[11px] font-semibold text-zinc-700">Nominal Refund Bersih *</Label>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={refundAmountOverride !== "" ? refundAmountOverride : String(computedNetRefund)}
                  onChange={(e) => setRefundAmountOverride(e.target.value)}
                  className="mt-1 h-9 text-xs bg-white font-mono font-bold text-zinc-950"
                  required
                />
              </div>
            </div>

            {currency !== "IDR" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-200/70">
                <div>
                  <Label className="text-[11px] font-semibold text-zinc-700">
                    Kurs IDR (Opsional, jika cair dalam Rupiah)
                  </Label>
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    placeholder="Contoh: 4480"
                    className="mt-1 h-9 text-xs bg-white font-mono"
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-semibold text-zinc-700">Estimasi Rupiah (IDR)</Label>
                  <div className="mt-1 h-9 px-3 flex items-center bg-white border border-zinc-200 rounded-md text-xs font-mono font-bold text-blue-700">
                    {computedIdrAmount ? `Rp ${computedIdrAmount.toLocaleString("id-ID")}` : "-"}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Method & Bank Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label className="text-xs font-semibold text-zinc-700">Metode Pengembalian</Label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as RefundMethod)}
                className="mt-1 w-full h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs text-zinc-800"
              >
                {direction === "to_customer" && (
                  <option value="deposit">Masuk ke Saldo Deposit Client/Agen (Otomatis)</option>
                )}
                {direction === "from_vendor" && (
                  <option value="vendor_credit">Saldo Deposit di Vendor (Otomatis tercatat)</option>
                )}
                <option value="bank_transfer">Transfer Bank</option>
                <option value="cash">Cash / Tunai</option>
              </select>
            </div>

            {direction === "to_customer" && (
              <div>
                <Label className="text-xs font-semibold text-zinc-700">
                  Tracking Dana Balik dari Vendor/Syarikah
                </Label>
                <select
                  value={vendorRefundStatus}
                  onChange={(e) => setVendorRefundStatus(e.target.value as VendorRefundStatus)}
                  className="mt-1 w-full h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs text-zinc-800"
                >
                  <option value="not_applicable">Tidak Ada / Tidak Perlu</option>
                  <option value="pending">Menunggu Refund dari Vendor/Syarikah</option>
                  <option value="received">Dana dari Vendor Sudah Masuk</option>
                </select>
              </div>
            )}
          </div>

          {method === "bank_transfer" && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-semibold text-zinc-700">Nama Bank</Label>
                <Input
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="BCA / BSI / Mandiri..."
                  className="mt-1 h-9 text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-zinc-700">No. Rekening</Label>
                <Input
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="Nomor rekening tujuan"
                  className="mt-1 h-9 text-xs font-mono"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-zinc-700">Atas Nama</Label>
                <Input
                  value={bankAccountName}
                  onChange={(e) => setBankAccountName(e.target.value)}
                  placeholder="Nama pemilik rekening"
                  className="mt-1 h-9 text-xs"
                />
              </div>
            </div>
          )}

          {/* Reason & Notes */}
          <div>
            <Label className="text-xs font-semibold text-zinc-700">Alasan Refund *</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Jamaah batal berangkat / Visa ditolak / Pengurangan 2 pax / Kelebihan transfer..."
              rows={2}
              className="mt-1 text-xs"
              required
            />
          </div>

          <div>
            <Label className="text-xs font-semibold text-zinc-700">Catatan Tambahan (Opsional)</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan internal finance..."
              className="mt-1 h-9 text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsCreateOpen(false)}
              className="h-9 px-4 text-xs"
            >
              Batal
            </Button>
            <Button
              type="submit"
              disabled={createRefund.isPending}
              className="h-9 px-5 bg-[#111111] hover:bg-[#242424] text-white text-xs font-semibold"
            >
              {createRefund.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Simpan Pengajuan Refund
            </Button>
          </div>
        </form>
      </Modal>

      {/* Detail & Process Modal */}
      <Modal
        isOpen={Boolean(activeRefund)}
        onClose={() => setActiveRefund(null)}
        title={activeRefund ? `Detail & Proses Refund ${activeRefund.number}` : "Detail Refund"}
        size="lg"
      >
        {activeRefund && (
          <div className="space-y-4">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Arah</span>
                <span className="font-semibold text-zinc-900">
                  {activeRefund.direction === "from_vendor"
                    ? "Dari Vendor / Syarikah"
                    : "Ke Customer / Agen"}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Order / Layanan</span>
                <span className="font-semibold text-zinc-900">
                  {activeRefund.referenceNumber || "-"} ({SERVICE_TYPE_LABELS[activeRefund.serviceType]})
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Tamu / Agen</span>
                <span className="font-semibold text-zinc-900">
                  {activeRefund.guestName}
                  {activeRefund.agentName && activeRefund.agentName !== activeRefund.guestName
                    ? ` (Agen: ${activeRefund.agentName})`
                    : ""}
                </span>
              </div>
              <div>
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Nominal Refund</span>
                <span className="font-mono font-bold text-sm text-[#111111]">
                  {formatCurrency(activeRefund.refundAmount, activeRefund.currency)}
                </span>
                {activeRefund.idrAmount && (
                  <span className="block text-[11px] font-mono text-blue-700 font-semibold">
                    Rp {Number(activeRefund.idrAmount).toLocaleString("id-ID")}
                  </span>
                )}
              </div>
              <div className="col-span-2">
                <span className="text-zinc-400 block text-[10px] uppercase font-bold">Alasan</span>
                <p className="text-zinc-800 mt-0.5">{activeRefund.reason}</p>
              </div>
              {activeRefund.bankName && (
                <div className="col-span-2 pt-2 border-t border-zinc-200">
                  <span className="text-zinc-400 block text-[10px] uppercase font-bold">Rekening Tujuan</span>
                  <p className="font-medium text-zinc-800 mt-0.5">
                    {activeRefund.bankName} · {activeRefund.bankAccountNumber || "-"} a.n.{" "}
                    {activeRefund.bankAccountName || "-"}
                  </p>
                </div>
              )}
            </div>

            {/* Editable processing fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold text-zinc-700">No. Referensi Transfer</Label>
                <Input
                  value={processTransferRef}
                  onChange={(e) => setProcessTransferRef(e.target.value)}
                  placeholder="No. bukti / ref transfer"
                  className="mt-1 h-9 text-xs font-mono"
                />
              </div>
              {activeRefund.currency !== "IDR" && (
                <div>
                  <Label className="text-xs font-semibold text-zinc-700">Kurs IDR Terkunci</Label>
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    value={processExchangeRate}
                    onChange={(e) => setProcessExchangeRate(e.target.value)}
                    placeholder="Contoh: 4480"
                    className="mt-1 h-9 text-xs font-mono"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold text-zinc-700">Status Dana Vendor/Syarikah</Label>
                <select
                  value={processVendorStatus}
                  onChange={(e) => setProcessVendorStatus(e.target.value as VendorRefundStatus)}
                  className="mt-1 w-full h-9 px-3 border border-[#e5e7eb] rounded-md bg-white text-xs text-zinc-800"
                >
                  <option value="not_applicable">Tidak Ada</option>
                  <option value="pending">Menunggu Vendor</option>
                  <option value="received">Dana Vendor Sudah Masuk</option>
                </select>
              </div>
              <div>
                <Label className="text-xs font-semibold text-zinc-700">Catatan</Label>
                <Input
                  value={processNotes}
                  onChange={(e) => setProcessNotes(e.target.value)}
                  placeholder="Catatan proses finance..."
                  className="mt-1 h-9 text-xs"
                />
              </div>
            </div>

            {activeRefund.direction === "to_customer" &&
              activeRefund.method === "deposit" &&
              activeRefund.status !== "completed" && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
                  Saat ditandai <strong>Selesai</strong>, nominal{" "}
                  <strong>{formatCurrency(activeRefund.refundAmount, activeRefund.currency)}</strong>{" "}
                  akan otomatis dikreditkan ke <strong>Saldo Deposit</strong> client/agen terkait.
                </div>
              )}

            {/* Action buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100">
              <div className="flex items-center gap-2">
                {activeRefund.status !== "completed" && activeRefund.status !== "rejected" && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={updateRefund.isPending}
                    onClick={() => handleUpdateStatus("rejected")}
                    className="h-9 px-3 text-xs font-semibold text-rose-600 border-rose-200 hover:bg-rose-50"
                  >
                    <XCircle className="h-3.5 w-3.5 mr-1.5" />
                    Tolak
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={updateRefund.isPending}
                  onClick={() => handleUpdateStatus(activeRefund.status)}
                  className="h-9 px-3 text-xs font-semibold"
                >
                  Simpan Catatan
                </Button>
                {activeRefund.status === "requested" && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={updateRefund.isPending}
                    onClick={() => handleUpdateStatus("approved")}
                    className="h-9 px-3 text-xs font-semibold border-sky-300 text-sky-700 hover:bg-sky-50"
                  >
                    Setujui (Approve)
                  </Button>
                )}
                {activeRefund.status !== "completed" && activeRefund.status !== "rejected" && (
                  <Button
                    type="button"
                    disabled={updateRefund.isPending}
                    onClick={() => handleUpdateStatus("completed")}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    {updateRefund.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Selesaikan / Cairkan
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Pakai Saldo Deposit Vendor Modal */}
      <Modal
        isOpen={Boolean(useDepositAccount)}
        onClose={() => setUseDepositAccount(null)}
        title={
          useDepositAccount
            ? `Pakai Saldo Deposit di ${useDepositAccount.vendorName}`
            : "Pakai Saldo Deposit Vendor"
        }
        size="md"
      >
        {useDepositAccount && (
          <form onSubmit={handleUseVendorDepositSubmit} className="space-y-4">
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-800">Sisa Saldo Tersedia</span>
              <span className="font-mono text-sm font-bold text-emerald-900">
                {formatCurrency(useDepositAccount.currentBalance, useDepositAccount.currency)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-semibold text-zinc-700">
                  Nominal Dipakai ({useDepositAccount.currency}) *
                </Label>
                <Input
                  type="number"
                  min="0.01"
                  max={parseFloat(useDepositAccount.currentBalance || "0") || undefined}
                  step="0.01"
                  value={useDepositAmount}
                  onChange={(e) => setUseDepositAmount(e.target.value)}
                  placeholder="0.00"
                  className="mt-1 h-9 text-xs font-mono"
                  required
                />
              </div>
              <div>
                <Label className="text-xs font-semibold text-zinc-700">
                  No. Order / Booking Baru (Opsional)
                </Label>
                <Input
                  value={useDepositRef}
                  onChange={(e) => setUseDepositRef(e.target.value)}
                  placeholder="BK-... / TB-..."
                  className="mt-1 h-9 text-xs font-mono"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold text-zinc-700">Keterangan Pemakaian *</Label>
              <Textarea
                value={useDepositDesc}
                onChange={(e) => setUseDepositDesc(e.target.value)}
                placeholder="Contoh: Dipakai untuk potong tagihan booking grup X periode Januari..."
                rows={2}
                className="mt-1 text-xs"
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setUseDepositAccount(null)}
                className="h-9 px-3 text-xs"
              >
                Batal
              </Button>
              <Button
                type="submit"
                disabled={useVendorDeposit.isPending}
                className="h-9 px-4 bg-[#111111] hover:bg-[#242424] text-white text-xs font-semibold"
              >
                {useVendorDeposit.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                )}
                Catat Pemakaian Saldo
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Riwayat Mutasi Saldo Vendor Modal */}
      <Modal
        isOpen={Boolean(historyAccount)}
        onClose={() => setHistoryAccount(null)}
        title={
          historyAccount
            ? `Riwayat Saldo di ${historyAccount.vendorName} (${historyAccount.currency})`
            : "Riwayat Saldo Vendor"
        }
        size="lg"
      >
        {historyAccount && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200">
                <div className="text-[10px] font-bold text-zinc-400 uppercase">Total Masuk</div>
                <div className="font-mono text-sm font-bold text-zinc-900 mt-0.5">
                  {formatCurrency(historyAccount.totalCredited, historyAccount.currency)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-zinc-50 border border-zinc-200">
                <div className="text-[10px] font-bold text-zinc-400 uppercase">Total Terpakai</div>
                <div className="font-mono text-sm font-bold text-zinc-900 mt-0.5">
                  {formatCurrency(historyAccount.totalUsed, historyAccount.currency)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] font-bold text-emerald-700 uppercase">Sisa Saldo</div>
                <div className="font-mono text-sm font-bold text-emerald-800 mt-0.5">
                  {formatCurrency(historyAccount.currentBalance, historyAccount.currency)}
                </div>
              </div>
            </div>

            <div className="border border-zinc-200 rounded-lg divide-y divide-zinc-100 max-h-80 overflow-y-auto">
              {historyAccount.transactions.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-400">Belum ada mutasi saldo.</div>
              ) : (
                historyAccount.transactions.map((tx) => {
                  const isUsage = tx.type === "usage"
                  return (
                    <div key={tx.id} className="p-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge
                            variant="outline"
                            className={`text-[10px] shadow-none ${
                              isUsage
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}
                          >
                            {isUsage ? "Pemakaian" : "Refund Masuk"}
                          </Badge>
                          {tx.referenceNumber && (
                            <span className="font-mono text-[11px] font-semibold text-zinc-700">
                              {tx.referenceNumber}
                            </span>
                          )}
                          <span className="text-[10px] text-zinc-400">
                            {formatDate(tx.createdAt)}
                          </span>
                        </div>
                        {tx.description && (
                          <p className="text-xs text-zinc-600 mt-1">{tx.description}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-xs font-bold ${
                            isUsage ? "text-rose-600" : "text-emerald-700"
                          }`}
                        >
                          {isUsage ? "-" : "+"}
                          {formatCurrency(tx.amount, tx.currency)}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-400 mt-0.5">
                          Saldo: {formatCurrency(tx.balanceAfter, tx.currency)}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        )}
      </Modal>
    </PageLayout>
  )
}
