import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  Plus,
  Edit,
  EyeOff,
  Compass,
  Car,
  CheckCircle2,
  Star,
} from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { authService } from '@/lib/auth';
import {
  useTourPackages,
  useDeactivateTourPackage,
  type TourPackage,
} from '@/lib/queries/tours';

export const Route = createFileRoute('/master-tours')({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: '/login' });
    }
  },
  component: MasterToursPage,
});

function formatMinPrice(pkg: TourPackage): string {
  const activeVehicles = (pkg.vehicles || []).filter((v) => v.isActive);
  const priced = activeVehicles
    .map((v) => Number(v.sellingPrice))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (priced.length === 0) return 'Belum Diatur';
  const min = Math.min(...priced);
  return `SAR ${min.toLocaleString('id-ID')}`;
}

function MasterToursPage() {
  const navigate = useNavigate();
  const { data: packages = [], isLoading, error } = useTourPackages();
  const deactivateMutation = useDeactivateTourPackage();

  const [searchTerm, setSearchTerm] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (cityFilter !== 'all' && pkg.city !== cityFilter) return false;
      if (statusFilter === 'active' && !pkg.isActive) return false;
      if (statusFilter === 'inactive' && pkg.isActive) return false;
      if (q) {
        const hay = `${pkg.title} ${pkg.slug} ${pkg.city} ${pkg.shortDescription || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [packages, searchTerm, cityFilter, statusFilter]);

  const activeCount = packages.filter((p) => p.isActive).length;
  const featuredCount = packages.filter((p) => p.isFeatured && p.isActive).length;
  const unpricedCount = packages.filter(
    (p) => p.isActive && (p.vehicles || []).every((v) => Number(v.sellingPrice) <= 0)
  ).length;

  const handleDeactivate = async (pkg: TourPackage) => {
    if (!confirm(`Nonaktifkan paket "${pkg.title}" dari katalog publik?`)) return;
    try {
      await deactivateMutation.mutateAsync(pkg.id);
      toast.success(`Paket "${pkg.title}" dinonaktifkan.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal menonaktifkan paket.');
    }
  };

  const columns: Column<TourPackage>[] = [
    {
      key: 'title',
      header: 'Paket Tour',
      sortable: true,
      render: (pkg) => (
        <div className="flex items-center gap-3 min-w-[220px]">
          {pkg.coverImageUrl ? (
            <img
              src={pkg.coverImageUrl}
              alt={pkg.title}
              className="w-12 h-9 rounded-md object-cover border border-zinc-200 shrink-0"
            />
          ) : (
            <div className="w-12 h-9 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-400 shrink-0">
              <Compass className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-zinc-900 text-sm truncate">{pkg.title}</span>
              {pkg.isFeatured && (
                <Star className="h-3.5 w-3.5 text-amber-500 fill-amber-400 shrink-0" />
              )}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono truncate">/{pkg.slug}</div>
          </div>
        </div>
      ),
    },
    {
      key: 'city',
      header: 'Kota & Durasi',
      sortable: true,
      render: (pkg) => (
        <div>
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/70">
            {pkg.city}
          </span>
          <div className="text-xs text-zinc-500 mt-1">{pkg.duration}</div>
        </div>
      ),
    },
    {
      key: 'vehicles',
      header: 'Armada & Harga Mulai',
      render: (pkg) => {
        const minText = formatMinPrice(pkg);
        const isUnpriced = minText === 'Belum Diatur';
        return (
          <div>
            <div className={`text-xs font-semibold ${isUnpriced ? 'text-amber-700' : 'text-zinc-900'}`}>
              {minText}
            </div>
            <div className="text-[11px] text-zinc-500 flex items-center gap-1 mt-0.5">
              <Car className="h-3 w-3" />
              {(pkg.vehicles || []).length} kendaraan · {(pkg.addons || []).length} add-on
            </div>
          </div>
        );
      },
    },
    {
      key: 'isActive',
      header: 'Status',
      sortable: true,
      render: (pkg) =>
        pkg.isActive ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="h-3 w-3" />
            Aktif
          </span>
        ) : (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-zinc-100 text-zinc-500 border border-zinc-200">
            Nonaktif
          </span>
        ),
    },
    {
      key: 'actions',
      header: 'Aksi',
      render: (pkg) => (
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            onClick={(e) => {
              e.stopPropagation();
              navigate({ to: '/master-tour-edit/$tourId', params: { tourId: String(pkg.id) } });
            }}
            className="h-8 px-2.5 text-xs"
          >
            <Edit className="h-3.5 w-3.5 mr-1" />
            Edit
          </Button>
          {pkg.isActive && (
            <Button
              size="sm"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                handleDeactivate(pkg);
              }}
              className="h-8 px-2 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50"
              title="Nonaktifkan paket"
            >
              <EyeOff className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <PageLayout
      title="Master Paket Tour"
      subtitle="Kelola katalog paket city tour, ziarah, armada, harga direct & agen, serta benefit."
      actions={
        <Button
          onClick={() => navigate({ to: '/create-master-tour' })}
          className="bg-[#111111] hover:bg-zinc-800 text-white text-xs h-9"
        >
          <Plus className="h-4 w-4 mr-1.5" />
          Tambah Paket Tour
        </Button>
      }
    >
      <div className="space-y-5">
        {/* Quick Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Total Paket Aktif</p>
            <p className="text-2xl font-bold text-zinc-900 mt-1">
              {activeCount} <span className="text-xs font-normal text-zinc-400">/ {packages.length} total</span>
            </p>
          </div>
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Paket Unggulan</p>
            <p className="text-2xl font-bold text-zinc-900 mt-1">{featuredCount}</p>
          </div>
          <div className="bg-white border border-[#e5e7eb] rounded-xl p-4">
            <p className="text-xs font-medium text-zinc-500">Harga Belum Diatur</p>
            <p className={`text-2xl font-bold mt-1 ${unpricedCount > 0 ? 'text-amber-600' : 'text-emerald-700'}`}>
              {unpricedCount}
            </p>
          </div>
        </div>

        <ListToolbar
          searchValue={searchTerm}
          onSearchChange={setSearchTerm}
          searchPlaceholder="Cari judul paket, slug, atau kota..."
          filters={[
            {
              key: 'city',
              label: 'Filter Kota',
              value: cityFilter,
              onChange: setCityFilter,
              options: [
                { value: 'all', label: 'Semua Kota' },
                { value: 'Makkah', label: 'Makkah' },
                { value: 'Madinah', label: 'Madinah' },
                { value: 'Al Ula', label: 'Al Ula' },
                { value: 'Thaif', label: 'Thaif' },
                { value: 'Jeddah', label: 'Jeddah' },
                { value: 'Lainnya', label: 'Lainnya' },
              ],
            },
            {
              key: 'status',
              label: 'Filter Status',
              value: statusFilter,
              onChange: setStatusFilter,
              options: [
                { value: 'all', label: 'Semua Status' },
                { value: 'active', label: 'Aktif' },
                { value: 'inactive', label: 'Nonaktif' },
              ],
            },
          ]}
          onReset={() => {
            setSearchTerm('');
            setCityFilter('all');
            setStatusFilter('all');
          }}
          filteredCount={filtered.length}
          totalCount={packages.length}
          itemLabel="paket tour"
        />

        {error ? (
          <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
            Gagal memuat daftar paket tour: {error.message}
          </div>
        ) : (
          <DataTable
            data={filtered}
            columns={columns}
            isLoading={isLoading}
            onRowClick={(pkg) =>
              navigate({ to: '/master-tour-edit/$tourId', params: { tourId: String(pkg.id) } })
            }
            emptyMessage="Belum ada paket tour. Tambahkan paket pertama atau jalankan seed script."
          />
        )}
      </div>
    </PageLayout>
  );
}
