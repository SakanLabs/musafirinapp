import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { toast } from 'sonner';
import { PageLayout } from '@/components/layout/PageLayout';
import { TourPackageForm } from '@/components/tours/TourPackageForm';
import { authService } from '@/lib/auth';
import { useCreateTourPackage, type TourPackagePayload } from '@/lib/queries/tours';

export const Route = createFileRoute('/create-master-tour')({
  beforeLoad: async () => {
    const isAuthenticated = await authService.isAuthenticated();
    if (!isAuthenticated) {
      throw redirect({ to: '/login' });
    }
  },
  component: CreateMasterTourPage,
});

function CreateMasterTourPage() {
  const navigate = useNavigate();
  const createMutation = useCreateTourPackage();

  const handleSubmit = async (payload: TourPackagePayload) => {
    try {
      await createMutation.mutateAsync(payload);
      toast.success('Paket tour baru berhasil disimpan.');
      navigate({ to: '/master-tours' });
    } catch (err: any) {
      toast.error(err?.message || 'Gagal membuat paket tour.');
    }
  };

  return (
    <PageLayout
      title="Tambah Paket Tour"
      subtitle="Buat paket tour baru lengkap dengan opsi kendaraan, harga, itinerary, dan benefit."
      showBackButton
    >
      <TourPackageForm
        onSubmit={handleSubmit}
        onCancel={() => navigate({ to: '/master-tours' })}
        isSubmitting={createMutation.isPending}
        submitLabel="Simpan Paket Tour"
      />
    </PageLayout>
  );
}
