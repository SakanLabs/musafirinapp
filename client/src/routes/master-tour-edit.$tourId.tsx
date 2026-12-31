import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { PageLayout } from '@/components/layout/PageLayout';
import { TourPackageForm } from '@/components/tours/TourPackageForm';
import { authService } from '@/lib/auth';
import {
  useTourPackage,
  useUpdateTourPackage,
  type TourPackagePayload,
} from '@/lib/queries/tours';

export const Route = createFileRoute('/master-tour-edit/$tourId')({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: '/login' });
    }
  },
  component: EditMasterTourPage,
});

function EditMasterTourPage() {
  const { tourId } = Route.useParams();
  const id = parseInt(tourId, 10);
  const navigate = useNavigate();
  const { data: tourPackage, isLoading, error } = useTourPackage(id);
  const updateMutation = useUpdateTourPackage();

  const handleSubmit = async (payload: TourPackagePayload) => {
    try {
      await updateMutation.mutateAsync({ id, data: payload });
      toast.success('Perubahan paket tour berhasil disimpan.');
      navigate({ to: '/master-tours' });
    } catch (err: any) {
      toast.error(err?.message || 'Gagal memperbarui paket tour.');
    }
  };

  return (
    <PageLayout
      title={tourPackage ? `Edit: ${tourPackage.title}` : 'Edit Paket Tour'}
      subtitle="Perbarui detail paket, foto, harga kendaraan, itinerary, atau daftar benefit."
      showBackButton
    >
      {isLoading ? (
        <div className="flex items-center justify-center py-20 text-zinc-500">
          <Loader2 className="h-6 w-6 animate-spin mr-2" />
          Memuat data paket tour...
        </div>
      ) : error || !tourPackage ? (
        <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          Paket tour tidak ditemukan atau gagal dimuat.
        </div>
      ) : (
        <TourPackageForm
          initialData={tourPackage}
          onSubmit={handleSubmit}
          onCancel={() => navigate({ to: '/master-tours' })}
          isSubmitting={updateMutation.isPending}
          submitLabel="Simpan Perubahan"
        />
      )}
    </PageLayout>
  );
}
