import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { Eye, Compass, Users, Calendar } from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { authService } from '@/lib/auth';
import { formatDate } from '@/lib/utils';
import { useTourBookings, type TourBooking } from '@/lib/queries/tours';

export const Route = createFileRoute('/tour-bookings')({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: '/login' });
    }
  },
  component: TourBookingsPage,
});

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  quoted: 'bg-sky-50 text-sky-700 border-sky-200',
  confirmed: 'bg-blue-50 text-blue-700 border-blue-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
};

const PAYMENT_BADGE: Record<string, string> = {
  unpaid: 'bg-rose-50 text-rose-700 border-rose-200',
  partial: 'bg-amber-50 text-amber-700 border-amber-200',
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

function TourBookingsPage() {
  const navigate = useNavigate();
  const { data: bookings = [], isLoading, error } = useTourBookings();

  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return bookings.filter((b) => {
      if (typeFilter !== 'all' && b.bookingType !== typeFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (paymentFilter !== 'all' && b.paymentStatus !== paymentFilter) return false;
      if (q) {
        const hay = [
          b.number,
          b.tourTitleSnapshot,
          b.customerName,
          b.customerPhone || '',
          b.customerEmail || '',
          b.vehicleNameSnapshot || '',
          b.driverName || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, searchTerm, typeFilter, statusFilter, paymentFilter]);

  const pendingCount = bookings.filter((b) => b.status === 'pending').length;
  const customCount = bookings.filter((b) => b.bookingType === 'custom').length;
  const confirmedCount = bookings.filter((b) => b.status === 'confirmed').length;

  const columns: Column<TourBooking>[] = [
    {
      key: 'number',
      header: 'Kode Booking',
      sortable: true,
      render: (b) => (
        <div>
          <div className="font-mono text-xs font-bold text-zinc-900">{b.number}</div>
          <span
            className={`inline-flex items-center mt-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
              b.bookingType === 'custom'
                ? 'bg-violet-50 text-violet-700 border-violet-200'
                : 'bg-zinc-100 text-zinc-700 border-zinc-200'
            }`}
          >
            {b.bookingType === 'custom' ? 'Custom Tour' : 'Paket'}
          </span>
        </div>
      ),
    },
    {
      key: 'tourTitleSnapshot',
      header: 'Paket & Jadwal',
      sortable: true,
      render: (b) => (
        <div className="min-w-[200px]">
          <div className="text-sm font-semibold text-zinc-900">{b.tourTitleSnapshot}</div>
          <div className="text-xs text-zinc-500 flex items-center gap-2 mt-0.5">
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3 w-3" />
              {formatDate(b.tourDate)}
              {b.pickupTime ? ` · ${b.pickupTime}` : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3 w-3" />
              {b.paxCount} Pax
            </span>
          </div>
          {b.vehicleNameSnapshot && (
            <div className="text-[11px] text-zinc-500 mt-0.5">{b.vehicleNameSnapshot}</div>
          )}
        </div>
      ),
    },
    {
      key: 'customerName',
      header: 'Pemesan',
      sortable: true,
      render: (b) => (
        <div>
          <div className="text-sm font-medium text-zinc-900">{b.customerName}</div>
          <div className="text-xs text-zinc-500">{b.customerPhone || b.customerEmail || '-'}</div>
          {b.userType === 'agent' && (
            <span className="inline-flex mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
              Agen
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'totalAmount',
      header: 'Total & Dokumen',
      sortable: true,
      render: (b) => {
        const amt = Number(b.totalAmount);
        const paid = Number(b.paidAmount || 0);
        return (
          <div>
            <div className={`text-sm font-semibold ${amt > 0 ? 'text-zinc-900' : 'text-amber-700'}`}>
              {amt > 0 ? `${b.currency} ${amt.toLocaleString('id-ID')}` : 'Belum Ditetapkan'}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap mt-1">
              <span
                className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold border capitalize ${
                  PAYMENT_BADGE[b.paymentStatus] || 'bg-zinc-100 text-zinc-600 border-zinc-200'
                }`}
              >
                {b.paymentStatus}
              </span>
              {b.invoiceNumber && (
                <span className="text-[10px] font-mono text-zinc-600 bg-zinc-100 px-1.5 py-0.5 rounded">
                  {b.invoiceNumber}
                </span>
              )}
            </div>
            {paid > 0 && (
              <div className="text-[11px] text-emerald-700 mt-0.5">
                Dibayar: {b.currency} {paid.toLocaleString('id-ID')}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      render: (b) => (
        <span
          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
            STATUS_BADGE[b.status] || 'bg-zinc-100 text-zinc-700 border-zinc-200'
          }`}
        >
          {b.status}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Aksi',
      render: (b) => (
        <Button
          size="sm"
          variant="outline"
          onClick={(e) => {
            e.stopPropagation();
            navigate({ to: '/tour-booking-detail/$id', params: { id: String(b.id) } });
          }}
          className="h-8 px-2.5 text-xs"
        >
          <Eye className="h-3.5 w-3.5 mr-1" />
          Kelola
        </Button>
      ),
    },
  ];

  return (
    <PageLayout
      title="Tour Bookings"
      subtitle="Daftar pesanan Paket Tour dan permintaan Custom Tour dari web customer."
      actions={
        <Button
          variant="outline"
          onClick={() => navigate({ to: '/master-tours' })}
          className="text-xs h-9"
        >
          <Compass className="h-4 w-4 mr-1.5" />
          Kelola Master Paket
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Menunggu Diproses (Pending)</p>
            <p className="text-2xl font-bold text-amber-600 mt-1">{pendingCount}</p>
          </div>
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Terkonfirmasi</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">{confirmedCount}</p>
          </div>
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Permintaan Custom Tour</p>
            <p className="text-2xl font-bold text-violet-700 mt-1">{customCount}</p>
          </div>
        </div>

        <ListToolbar
          searchValue={searchTerm}
          onSearchChange={setSearchTerm}
          searchPlaceholder="Cari kode booking, nama paket, pemesan, atau driver..."
          filters={[
            {
              key: 'type',
              label: 'Tipe',
              value: typeFilter,
              onChange: setTypeFilter,
              options: [
                { value: 'all', label: 'Semua Tipe' },
                { value: 'package', label: 'Paket Katalog' },
                { value: 'custom', label: 'Custom Tour' },
              ],
            },
            {
              key: 'status',
              label: 'Status Booking',
              value: statusFilter,
              onChange: setStatusFilter,
              options: [
                { value: 'all', label: 'Semua Status' },
                { value: 'pending', label: 'Pending' },
                { value: 'confirmed', label: 'Confirmed' },
                { value: 'completed', label: 'Completed' },
                { value: 'cancelled', label: 'Cancelled' },
              ],
            },
            {
              key: 'paymentStatus',
              label: 'Pembayaran',
              value: paymentFilter,
              onChange: setPaymentFilter,
              options: [
                { value: 'all', label: 'Semua Pembayaran' },
                { value: 'unpaid', label: 'Unpaid' },
                { value: 'partial', label: 'Partial' },
                { value: 'paid', label: 'Paid' },
              ],
            },
          ]}
          onReset={() => {
            setSearchTerm('');
            setTypeFilter('all');
            setStatusFilter('all');
            setPaymentFilter('all');
          }}
          filteredCount={filtered.length}
          totalCount={bookings.length}
          itemLabel="booking tour"
        />

        {error ? (
          <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
            Gagal memuat daftar booking tour: {error.message}
          </div>
        ) : (
          <DataTable
            data={filtered}
            columns={columns}
            isLoading={isLoading}
            onRowClick={(b) =>
              navigate({ to: '/tour-booking-detail/$id', params: { id: String(b.id) } })
            }
            emptyMessage="Belum ada pesanan Paket Tour atau Custom Tour masuk."
          />
        )}
      </div>
    </PageLayout>
  );
}
