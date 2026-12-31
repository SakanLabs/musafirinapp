import { createFileRoute, redirect } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Loader2,
  Save,
  MessageCircle,
  Calendar,
  MapPin,
  Users,
  Car,
  UserCheck,
  Phone,
  Mail,
  FileText,
  CreditCard,
  Receipt,
  CheckCircle2,
  Eye,
  Plus,
  Trash2,
  Building2,
  Wallet,
  Banknote,
  Check,
} from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { DueDateModal } from '@/components/modals/DueDateModal';
import { TransportationPaymentModal } from '@/components/modals/TransportationPaymentModal';
import { authService } from '@/lib/auth';
import { formatCurrency, formatDate } from '@/lib/utils';
import {
  useTourBooking,
  useTourBookingBilling,
  useUpdateTourBooking,
  useCreateTourInvoice,
  usePayTourBooking,
  useDeleteTourPayment,
  type TourLineItem,
} from '@/lib/queries/tours';

export const Route = createFileRoute('/tour-booking-detail/$id')({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: '/login' });
    }
  },
  component: TourBookingDetailPage,
});

function sanitizePhoneForWa(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return null;
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  return digits;
}

const openTourPdf = (kind: 'invoice' | 'receipt', number: string) => {
  window.open(`/api/tour-bookings/${kind}/${encodeURIComponent(number.trim())}?view=true`, '_blank');
};

const INVOICE_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  sent: 'Terkirim',
  partially_paid: 'Sebagian',
  paid: 'Lunas',
  overdue: 'Jatuh Tempo',
  cancelled: 'Dibatalkan',
};

function TourBookingDetailPage() {
  const { id } = Route.useParams();
  const bookingId = parseInt(id, 10);

  const { data: booking, isLoading, error } = useTourBooking(bookingId);
  const { data: billingData } = useTourBookingBilling(bookingId);

  const updateMutation = useUpdateTourBooking();
  const createInvoiceMutation = useCreateTourInvoice();
  const payMutation = usePayTourBooking();
  const deletePaymentMutation = useDeleteTourPayment();

  // Operational fields
  const [status, setStatus] = useState('pending');
  const [costAmount, setCostAmount] = useState('0');
  const [vehicleNameSnapshot, setVehicleNameSnapshot] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [vehiclePlateNumber, setVehiclePlateNumber] = useState('');
  const [muthowifName, setMuthowifName] = useState('');
  const [notes, setNotes] = useState('');

  // Editable invoice line items (used when generating/updating Invoice)
  const [invoiceItems, setInvoiceItems] = useState<TourLineItem[]>([]);
  const [invoiceDiscount, setInvoiceDiscount] = useState('0');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [itemsInitialized, setItemsInitialized] = useState(false);

  // Modals
  const [isDueDateModalOpen, setIsDueDateModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);

  useEffect(() => {
    if (!booking) return;
    setStatus(booking.status || 'pending');
    setCostAmount(String(booking.costAmount ?? '0'));
    setVehicleNameSnapshot(booking.vehicleNameSnapshot || '');
    setDriverName(booking.driverName || '');
    setDriverPhone(booking.driverPhone || '');
    setVehiclePlateNumber(booking.vehiclePlateNumber || '');
    setMuthowifName(booking.muthowifName || '');
    setNotes(booking.notes || '');
  }, [booking]);

  useEffect(() => {
    if (!billingData || itemsInitialized) return;
    if (billingData.invoice?.items?.length) {
      setInvoiceItems(billingData.invoice.items);
      setInvoiceDiscount(String(billingData.invoice.meta?.discount ?? '0'));
      setInvoiceNotes(billingData.invoice.notes || '');
    } else if (billingData.defaultItems?.length) {
      setInvoiceItems(billingData.defaultItems);
    } else if (booking) {
      setInvoiceItems([
        {
          description: `${booking.tourTitleSnapshot} (${booking.paxCount} Pax)`,
          quantity: 1,
          unitPrice: Number(booking.totalAmount) || 0,
          subtotal: Number(booking.totalAmount) || 0,
        },
      ]);
    }
    setItemsInitialized(true);
  }, [billingData, booking, itemsInitialized]);

  const invoice = billingData?.invoice || null;
  const payments = billingData?.payments || [];
  const receipts = billingData?.receipts || [];
  const summary = billingData?.summary;

  const currency = summary?.currency || booking?.currency || 'SAR';
  const draftSubtotal = invoiceItems.reduce(
    (acc, item) => acc + (Number(item.quantity) || 1) * (Number(item.unitPrice) || 0),
    0
  );
  const draftDiscountNum = Math.max(0, Number(invoiceDiscount) || 0);
  const draftTotal = Math.max(0, Number((draftSubtotal - draftDiscountNum).toFixed(2)));

  const totalAmount = summary?.totalAmount ?? Number(booking?.totalAmount || 0);
  const paidAmount = summary?.paidAmount ?? 0;
  const remainingBalance = summary?.remainingBalance ?? Math.max(0, totalAmount - paidAmount);
  const paymentPercent = totalAmount > 0 ? Math.min(100, Math.round((paidAmount / totalAmount) * 100)) : 0;
  const margin = (totalAmount > 0 ? totalAmount : draftTotal) - (Number(costAmount) || 0);

  const handleUpdateInvoiceItem = (idx: number, field: keyof TourLineItem, value: string) => {
    setInvoiceItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item };
        if (field === 'description') next.description = value;
        if (field === 'quantity') next.quantity = Math.max(1, parseInt(value, 10) || 1);
        if (field === 'unitPrice') next.unitPrice = Math.max(0, parseFloat(value) || 0);
        next.subtotal = Number((next.quantity * next.unitPrice).toFixed(2));
        return next;
      })
    );
  };

  const handleGenerateInvoice = async (
    dueDate: string,
    options?: { sendEmail?: boolean; sendWhatsApp?: boolean }
  ) => {
    const validItems = invoiceItems.filter((i) => i.description.trim().length > 0);
    if (validItems.length === 0 || draftTotal <= 0) {
      toast.error('Pastikan rincian item tagihan terisi dan total lebih dari 0.');
      return;
    }
    try {
      const res = await createInvoiceMutation.mutateAsync({
        id: bookingId,
        data: {
          items: validItems,
          discount: draftDiscountNum,
          amount: draftTotal,
          costAmount: Number(costAmount) || 0,
          dueDate,
          notes: invoiceNotes || undefined,
          sendEmail: options?.sendEmail,
          sendWhatsApp: options?.sendWhatsApp,
        },
      });
      setIsDueDateModalOpen(false);
      toast.success(`Invoice ${res.data.number} berhasil diterbitkan!`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menerbitkan invoice.');
    }
  };

  const handleRecordPayment = async (data: {
    amount: number;
    method: 'bank_transfer' | 'deposit' | 'cash';
    referenceNumber?: string;
    description?: string;
    autoGenerateReceipt: boolean;
  }) => {
    const res = await payMutation.mutateAsync({ id: bookingId, data });
    const receiptNo = res?.data?.receipt?.number;
    toast.success(
      receiptNo
        ? `Pembayaran dicatat & kwitansi ${receiptNo} diterbitkan!`
        : 'Pembayaran berhasil dicatat!'
    );
  };

  const handleDeletePayment = async (paymentId: number, amount: number) => {
    if (!window.confirm(`Batalkan pembayaran sebesar ${formatCurrency(amount, currency)} beserta kwitansinya?`)) {
      return;
    }
    try {
      await deletePaymentMutation.mutateAsync({ id: bookingId, paymentId });
      toast.success('Pembayaran dibatalkan dan saldo dihitung ulang.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal membatalkan pembayaran.');
    }
  };

  const handleSaveOperational = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateMutation.mutateAsync({
        id: bookingId,
        data: {
          status: status as any,
          costAmount,
          vehicleNameSnapshot,
          driverName,
          driverPhone,
          vehiclePlateNumber,
          muthowifName,
          notes,
        },
      });
      toast.success('Data operasional booking tour berhasil diperbarui.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memperbarui booking tour.');
    }
  };

  const handleOpenWhatsApp = (context: 'general' | 'invoice' = 'general') => {
    if (!booking) return;
    const waNumber = sanitizePhoneForWa(booking.customerPhone);
    const effectiveTotal = totalAmount > 0 ? totalAmount : draftTotal;
    let bodyText = '';

    if (context === 'invoice' && invoice) {
      bodyText =
        `Assalamu'alaikum Bapak/Ibu ${booking.customerName},\n\n` +
        `Invoice resmi (${invoice.number}) untuk ${booking.tourTitleSnapshot} (${booking.number}) telah terbit:\n` +
        `Total Tagihan: ${currency} ${Number(invoice.amount).toLocaleString('id-ID')}\n` +
        `Sisa Tagihan: ${currency} ${remainingBalance.toLocaleString('id-ID')}\n` +
        `Jatuh Tempo: ${formatDate(invoice.dueDate)}\n\n` +
        `Pembayaran via Bank Syariah Indonesia (BSI)\n` +
        `No. Rekening: 7254459741 a.n. PT Thalhah Insan Rabbani.\n` +
        `Mohon kirimkan bukti transfer di chat ini agar kwitansi resmi segera kami terbitkan.`;
    } else {
      const driverLine = driverName
        ? `\nDriver: ${driverName}${driverPhone ? ` (${driverPhone})` : ''}${vehiclePlateNumber ? ` | Plat: ${vehiclePlateNumber}` : ''}`
        : '';
      bodyText =
        `Assalamu'alaikum Bapak/Ibu ${booking.customerName},\n\n` +
        `Terkait pesanan ${booking.tourTitleSnapshot} (${booking.number}) pada ${formatDate(booking.tourDate)} (${booking.paxCount} pax):\n` +
        `Status: ${status.toUpperCase()}\n` +
        `Total: ${effectiveTotal > 0 ? `${currency} ${effectiveTotal.toLocaleString('id-ID')}` : 'Menunggu konfirmasi harga'}${driverLine}\n\n` +
        `Terima kasih telah mempercayakan perjalanan bersama Musafirin.`;
    }

    const message = encodeURIComponent(bodyText);
    const url = waNumber ? `https://wa.me/${waNumber}?text=${message}` : `https://wa.me/?text=${message}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const stepInvoiceDone = Boolean(invoice);
  const stepPaymentDone = paidAmount > 0;
  const stepReceiptDone = receipts.length > 0 && remainingBalance === 0 && totalAmount > 0;

  return (
    <PageLayout
      title={booking ? `Booking ${booking.number}` : 'Detail Booking Tour'}
      subtitle={booking ? booking.tourTitleSnapshot : 'Kelola invoice, pembayaran, kwitansi, dan penugasan armada.'}
      showBackButton
      actions={
        booking ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenWhatsApp('general')}
            className="text-xs h-9 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
          >
            <MessageCircle className="h-4 w-4 mr-1.5" />
            WhatsApp Pemesan
          </Button>
        ) : undefined
      }
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-20 text-zinc-500">
          <Loader2 className="h-6 w-6 animate-spin mr-2" />
          Memuat detail booking tour...
        </div>
      ) : error || !booking ? (
        <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          Booking tour tidak ditemukan atau gagal dimuat.
        </div>
      ) : (
        <div className="space-y-6 max-w-6xl pb-12">
          {/* 3-Step Payment Lifecycle Stepper */}
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  step: '1',
                  label: 'Invoice Resmi',
                  sub: invoice
                    ? `${invoice.number} (${INVOICE_STATUS_LABELS[invoice.status] || invoice.status})`
                    : 'Belum diterbitkan',
                  done: stepInvoiceDone,
                },
                {
                  step: '2',
                  label: 'Pembayaran (DP / Pelunasan)',
                  sub:
                    paidAmount > 0
                      ? `${paymentPercent}% (${formatCurrency(paidAmount, currency)})`
                      : 'Belum ada pembayaran',
                  done: stepPaymentDone,
                },
                {
                  step: '3',
                  label: 'Kwitansi (Receipt)',
                  sub: receipts.length > 0 ? `${receipts.length} kwitansi terbit` : 'Menunggu pembayaran',
                  done: stepReceiptDone,
                },
              ].map((s) => (
                <div
                  key={s.step}
                  className={`flex items-start gap-2.5 p-3 rounded-lg border ${
                    s.done ? 'bg-emerald-50/50 border-emerald-200/80' : 'bg-zinc-50/60 border-zinc-200/70'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                      s.done ? 'bg-emerald-600 text-white' : 'bg-zinc-200 text-zinc-600'
                    }`}
                  >
                    {s.done ? <Check className="w-3.5 h-3.5" /> : s.step}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-900">{s.label}</div>
                    <div className="text-[11px] text-zinc-500 truncate mt-0.5">{s.sub}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column (4 cols): Order & Customer Info + Operational Assignment */}
            <div className="lg:col-span-4 space-y-5">
              <div className="bg-white border border-[#e5e7eb] rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                  <h2 className="text-sm font-bold text-zinc-900">Informasi Pesanan</h2>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                      booking.bookingType === 'custom'
                        ? 'bg-violet-50 text-violet-700 border-violet-200'
                        : 'bg-zinc-100 text-zinc-700 border-zinc-200'
                    }`}
                  >
                    {booking.bookingType === 'custom' ? 'Custom Tour' : 'Paket Katalog'}
                  </span>
                </div>

                <dl className="space-y-3 text-sm">
                  <div>
                    <dt className="text-xs text-zinc-500">Program Tour</dt>
                    <dd className="font-semibold text-zinc-900 mt-0.5">{booking.tourTitleSnapshot}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="text-xs text-zinc-500 flex items-center gap-1">
                        <Calendar className="h-3 w-3" /> Tanggal
                      </dt>
                      <dd className="font-medium text-zinc-900 mt-0.5">{formatDate(booking.tourDate)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Jam Jemput</dt>
                      <dd className="font-medium text-zinc-900 mt-0.5">{booking.pickupTime || '-'}</dd>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <dt className="text-xs text-zinc-500 flex items-center gap-1">
                        <Users className="h-3 w-3" /> Peserta
                      </dt>
                      <dd className="font-medium text-zinc-900 mt-0.5">{booking.paxCount} Pax</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500 flex items-center gap-1">
                        <Car className="h-3 w-3" /> Kendaraan
                      </dt>
                      <dd className="font-medium text-zinc-900 mt-0.5">{booking.vehicleNameSnapshot || '-'}</dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-xs text-zinc-500 flex items-center gap-1">
                      <MapPin className="h-3 w-3" /> Lokasi Jemput
                    </dt>
                    <dd className="font-medium text-zinc-900 mt-0.5">{booking.pickupLocation || '-'}</dd>
                  </div>
                </dl>

                {booking.bookingType === 'custom' && booking.customDetails && (
                  <div className="pt-3 border-t border-zinc-100 space-y-1.5">
                    <h3 className="text-xs font-semibold text-violet-700">Detail Custom Tour</h3>
                    <div className="bg-violet-50/50 border border-violet-200/70 rounded-lg p-3 space-y-1 text-xs text-zinc-700">
                      <div><strong>Kota Mulai:</strong> {booking.customDetails.startCity || '-'}</div>
                      <div><strong>Destinasi:</strong> {booking.customDetails.destinations || '-'}</div>
                      <div><strong>Durasi:</strong> {booking.customDetails.duration || '-'}</div>
                      <div><strong>Armada:</strong> {booking.customDetails.preferredVehicle || '-'}</div>
                      <div><strong>Muthawwif:</strong> {booking.customDetails.needsMuthowif ? 'Ya' : 'Tidak'}</div>
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-zinc-100 space-y-1.5">
                  <div className="text-xs font-bold text-zinc-500 uppercase">Pemesan</div>
                  <div className="text-sm font-semibold text-zinc-900">{booking.customerName}</div>
                  <div className="text-xs text-zinc-600 flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-zinc-400" />
                    {booking.customerPhone || '-'}
                  </div>
                  <div className="text-xs text-zinc-600 flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 text-zinc-400" />
                    {booking.customerEmail || '-'}
                  </div>
                </div>
              </div>

              <form onSubmit={handleSaveOperational} className="bg-white border border-[#e5e7eb] rounded-xl p-5 space-y-4">
                <h2 className="text-sm font-bold text-zinc-900 border-b border-zinc-100 pb-2.5 flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-zinc-600" />
                  Status & Penugasan Lapangan
                </h2>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Status Booking</label>
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                      className="w-full h-9 px-2.5 border border-input rounded-md bg-white text-xs"
                    >
                      <option value="pending">Pending</option>
                      <option value="confirmed">Confirmed</option>
                      <option value="completed">Completed</option>
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">
                      Harga Modal Internal ({currency})
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={costAmount}
                      onChange={(e) => setCostAmount(e.target.value)}
                      className="h-9 text-xs"
                    />
                    <p className={`text-[11px] mt-1 font-medium ${margin >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      Estimasi Margin: {formatCurrency(margin, currency)}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Armada Ditugaskan</label>
                    <Input
                      value={vehicleNameSnapshot}
                      onChange={(e) => setVehicleNameSnapshot(e.target.value)}
                      placeholder="Contoh: Hyundai Staria 2024"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Nomor Plat</label>
                    <Input
                      value={vehiclePlateNumber}
                      onChange={(e) => setVehiclePlateNumber(e.target.value)}
                      placeholder="ABC 1234"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Nama Driver</label>
                    <Input
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder="Nama driver"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">No. HP / WA Driver</label>
                    <Input
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      placeholder="+966 5..."
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Nama Muthawwif (Opsional)</label>
                    <Input
                      value={muthowifName}
                      onChange={(e) => setMuthowifName(e.target.value)}
                      placeholder="Kosongkan bila tanpa muthawwif"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-zinc-700 mb-1">Catatan Lapangan</label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full px-2.5 py-2 border border-input rounded-md text-xs"
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={updateMutation.isPending}
                  className="w-full h-9 text-xs bg-[#111111] hover:bg-zinc-800 text-white"
                >
                  {updateMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  Simpan Data Operasional
                </Button>
              </form>
            </div>

            {/* Right Column (8 cols): Invoice, Payments & Receipts */}
            <div className="lg:col-span-8 space-y-6">
              <Card className="border border-[#e5e7eb] rounded-xl bg-white shadow-none overflow-hidden">
                <CardHeader className="px-6 py-4 border-b border-zinc-100 bg-zinc-50/40 flex flex-row flex-wrap items-center justify-between gap-3 space-y-0">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-[#111111] uppercase tracking-wider">
                        Tagihan, Invoice & Kwitansi
                      </h2>
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-bold uppercase ${
                          summary?.paymentStatus === 'paid'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : summary?.paymentStatus === 'partial'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                        }`}
                      >
                        {summary?.paymentStatus === 'paid'
                          ? 'Lunas'
                          : summary?.paymentStatus === 'partial'
                            ? 'Sebagian'
                            : 'Belum Bayar'}
                      </Badge>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Atur rincian biaya, terbitkan Invoice PDF resmi, catat pembayaran DP/pelunasan, dan terbitkan Kwitansi.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsDueDateModalOpen(true)}
                      disabled={createInvoiceMutation.isPending}
                      className="h-8 text-xs font-semibold"
                    >
                      <FileText className="h-3.5 w-3.5 mr-1.5" />
                      {invoice ? 'Perbarui Invoice' : 'Generate Invoice'}
                    </Button>
                    {remainingBalance > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setIsPaymentModalOpen(true)}
                        disabled={payMutation.isPending}
                        className="h-8 px-3.5 bg-[#111111] hover:bg-[#242424] text-white font-semibold text-xs"
                      >
                        <CreditCard className="h-3.5 w-3.5 mr-1.5" />
                        Terima Pembayaran
                      </Button>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="p-6 space-y-6">
                  {/* Summary Metrics */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 bg-zinc-50/70 rounded-xl border border-zinc-200/70">
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Total Tagihan</span>
                      <p className="text-xl font-bold font-mono text-zinc-900">
                        {formatCurrency(totalAmount, currency)}
                      </p>
                      <p className="text-[11px] text-zinc-400">{booking.paxCount} Pax</p>
                    </div>
                    <div className="space-y-1 border-t md:border-t-0 md:border-l border-zinc-200/60 pt-3 md:pt-0 md:pl-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Telah Dibayar</span>
                      <p className="text-xl font-bold font-mono text-emerald-600">
                        {formatCurrency(paidAmount, currency)}
                      </p>
                      <div className="flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{paymentPercent}% Terbayar</span>
                      </div>
                    </div>
                    <div className="space-y-1 border-t md:border-t-0 md:border-l border-zinc-200/60 pt-3 md:pt-0 md:pl-4">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Sisa Tagihan</span>
                      <p className={`text-xl font-bold font-mono ${remainingBalance === 0 && totalAmount > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {formatCurrency(remainingBalance, currency)}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {remainingBalance === 0 && totalAmount > 0 ? 'Tagihan lunas' : 'Menunggu pelunasan'}
                      </p>
                    </div>
                  </div>

                  {/* Invoice Status Row */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600 border-b border-zinc-100 pb-2">
                      Invoice Resmi
                    </h3>
                    {invoice ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 px-4 py-3 text-xs">
                        <div className="flex items-center gap-3 flex-wrap">
                          <FileText className="w-4 h-4 text-zinc-500" />
                          <span className="font-mono font-semibold text-zinc-900">{invoice.number}</span>
                          <Badge variant="outline" className="text-[10px] font-bold uppercase">
                            {INVOICE_STATUS_LABELS[invoice.status] || invoice.status}
                          </Badge>
                          <span className="text-zinc-500">Jatuh tempo: {formatDate(invoice.dueDate)}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openTourPdf('invoice', invoice.number)}
                            className="h-7 text-[11px] px-2.5"
                          >
                            <Eye className="w-3 h-3 mr-1" />
                            Lihat PDF
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenWhatsApp('invoice')}
                            className="h-7 text-[11px] px-2.5 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                          >
                            <MessageCircle className="w-3 h-3 mr-1" />
                            Kirim WA
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-500">
                        Belum ada invoice. Sesuaikan rincian item di bawah lalu klik <strong>"Generate Invoice"</strong>.
                      </p>
                    )}
                  </div>

                  {/* Editable Invoice Line Items */}
                  <div className="space-y-3 pt-2 border-t border-zinc-100">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600">
                          Rincian Item Invoice
                        </h3>
                        <p className="text-[11px] text-zinc-400">
                          Ubah harga atau tambah item (termasuk untuk Custom Tour), lalu klik "Generate / Perbarui Invoice".
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() =>
                          setInvoiceItems((prev) => [
                            ...prev,
                            { description: '', quantity: 1, unitPrice: 0, subtotal: 0 },
                          ])
                        }
                      >
                        <Plus className="w-3 h-3 mr-1" />
                        Tambah Item
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {invoiceItems.map((item, idx) => (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-12 sm:col-span-6">
                            <Input
                              value={item.description}
                              onChange={(e) => handleUpdateInvoiceItem(idx, 'description', e.target.value)}
                              placeholder="Deskripsi layanan (armada, muthawwif, tiket, dll.)"
                              className="h-9 text-xs"
                            />
                          </div>
                          <div className="col-span-3 sm:col-span-1">
                            <Input
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) => handleUpdateInvoiceItem(idx, 'quantity', e.target.value)}
                              className="h-9 text-xs text-center"
                              title="Qty"
                            />
                          </div>
                          <div className="col-span-5 sm:col-span-2">
                            <Input
                              type="number"
                              step="0.01"
                              min={0}
                              value={item.unitPrice}
                              onChange={(e) => handleUpdateInvoiceItem(idx, 'unitPrice', e.target.value)}
                              className="h-9 text-xs font-mono"
                              placeholder="Harga"
                            />
                          </div>
                          <div className="col-span-3 sm:col-span-2 text-right text-xs font-mono font-semibold text-zinc-800">
                            {formatCurrency(item.quantity * item.unitPrice, currency)}
                          </div>
                          <div className="col-span-1 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setInvoiceItems((prev) =>
                                  prev.length <= 1
                                    ? [{ description: '', quantity: 1, unitPrice: 0, subtotal: 0 }]
                                    : prev.filter((_, i) => i !== idx)
                                )
                              }
                              className="h-8 w-8 p-0 text-zinc-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Diskon ({currency})
                        </label>
                        <Input
                          type="number"
                          step="0.01"
                          min={0}
                          value={invoiceDiscount}
                          onChange={(e) => setInvoiceDiscount(e.target.value)}
                          className="h-9 text-xs font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-zinc-600 mb-1">
                          Catatan Invoice (Tampil di PDF)
                        </label>
                        <Input
                          value={invoiceNotes}
                          onChange={(e) => setInvoiceNotes(e.target.value)}
                          placeholder="Contoh: Harga termasuk BBM & parkir; DP minimal 50%."
                          className="h-9 text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-lg bg-zinc-50 border border-zinc-200 text-xs">
                      <span className="text-zinc-600 font-medium">Total Item Invoice Saat Ini</span>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-bold font-mono text-zinc-900">
                          {formatCurrency(draftTotal, currency)}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setIsDueDateModalOpen(true)}
                          disabled={createInvoiceMutation.isPending}
                          className="h-8 text-xs bg-[#111111] hover:bg-zinc-800 text-white"
                        >
                          <FileText className="w-3.5 h-3.5 mr-1.5" />
                          {invoice ? 'Simpan & Perbarui Invoice' : 'Generate Invoice'}
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Payment History & Receipts */}
                  <div className="space-y-3 pt-2 border-t border-zinc-100">
                    <div className="flex items-center justify-between pb-1">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-600">
                        Riwayat Pembayaran & Kwitansi Resmi (Receipts)
                      </h3>
                      <span className="text-xs text-zinc-400 font-medium">{payments.length} transaksi</span>
                    </div>

                    {payments.length > 0 ? (
                      <div className="overflow-x-auto rounded-lg border border-zinc-200">
                        <table className="w-full text-xs">
                          <thead className="bg-zinc-50 border-b border-zinc-200">
                            <tr>
                              <th className="text-left font-bold text-zinc-600 py-2.5 px-3 uppercase">Tanggal</th>
                              <th className="text-left font-bold text-zinc-600 py-2.5 px-3 uppercase">Metode</th>
                              <th className="text-left font-bold text-zinc-600 py-2.5 px-3 uppercase">Termin & Ref</th>
                              <th className="text-right font-bold text-zinc-600 py-2.5 px-3 uppercase">Nominal</th>
                              <th className="text-right font-bold text-zinc-600 py-2.5 px-3 uppercase">Kwitansi</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {payments.map((p) => (
                              <tr key={p.id} className="hover:bg-zinc-50/60">
                                <td className="py-3 px-3 font-mono text-zinc-700">{formatDate(p.paidAt)}</td>
                                <td className="py-3 px-3">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 text-[11px] font-medium">
                                    {p.method === 'bank_transfer' ? (
                                      <><Building2 className="w-3 h-3 text-zinc-500" /> Transfer Bank</>
                                    ) : p.method === 'deposit' ? (
                                      <><Wallet className="w-3 h-3 text-emerald-600" /> Deposit</>
                                    ) : (
                                      <><Banknote className="w-3 h-3 text-zinc-500" /> Tunai</>
                                    )}
                                  </span>
                                </td>
                                <td className="py-3 px-3">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-50 text-sky-700 border border-sky-200">
                                      {p.terminLabel}
                                    </span>
                                    <span className="font-mono text-zinc-700">{p.referenceNumber || '-'}</span>
                                  </div>
                                  {p.meta?.description && (
                                    <div className="text-[11px] text-zinc-500 mt-0.5">{p.meta.description}</div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono font-bold text-emerald-600">
                                  {formatCurrency(p.amount, currency)}
                                </td>
                                <td className="py-3 px-3 text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {p.receiptNumber ? (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => openTourPdf('receipt', p.receiptNumber!)}
                                        className="h-7 text-[11px] px-2"
                                      >
                                        <Receipt className="w-3 h-3 mr-1" />
                                        {p.receiptNumber}
                                      </Button>
                                    ) : (
                                      <span className="text-zinc-400 text-[11px]">-</span>
                                    )}
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => handleDeletePayment(p.id, parseFloat(p.amount))}
                                      disabled={deletePaymentMutation.isPending}
                                      className="h-7 w-7 p-0 text-zinc-400 hover:text-rose-600 hover:bg-rose-50"
                                      title="Batalkan pembayaran ini"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="text-center py-6 border border-dashed border-zinc-200 rounded-lg bg-zinc-50/40 text-xs text-zinc-500">
                        Belum ada pembayaran yang tercatat untuk booking ini.
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>

          <DueDateModal
            isOpen={isDueDateModalOpen}
            onClose={() => setIsDueDateModalOpen(false)}
            onSubmit={handleGenerateInvoice}
            isLoading={createInvoiceMutation.isPending}
          />

          <TransportationPaymentModal
            isOpen={isPaymentModalOpen}
            onClose={() => setIsPaymentModalOpen(false)}
            bookingNumber={booking.number}
            totalAmount={totalAmount}
            paidAmount={paidAmount}
            remainingBalance={remainingBalance}
            currency={currency}
            clientName={billingData?.client?.name || booking.customerName}
            clientDepositBalance={summary?.clientDepositBalance || 0}
            title="Penerimaan Pembayaran Paket Tour"
            installmentDescription="Pembayaran Termin Paket Tour"
            onSubmit={handleRecordPayment}
            isLoading={payMutation.isPending}
          />
        </div>
      )}
    </PageLayout>
  );
}
