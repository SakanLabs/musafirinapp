import { useState, useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Plus,
  Trash2,
  Upload,
  Loader2,
  Save,
  Car,
  Sparkles,
  CheckCircle2,
  XCircle,
  AlertCircle,
  MapPin,
  Image as ImageIcon,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import {
  useUploadTourImage,
  type TourPackage,
  type TourPackagePayload,
  type TourPackageVehicle,
  type TourPackageAddon,
  type TourItineraryStep,
} from '@/lib/queries/tours';

const CITIES = ['Makkah', 'Madinah', 'Al Ula', 'Thaif', 'Jeddah', 'Lainnya'];
const CATEGORIES = [
  { value: 'city_tour', label: 'City Tour' },
  { value: 'ziarah', label: 'Ziarah' },
  { value: 'day_trip', label: 'Day Trip' },
  { value: 'heritage', label: 'Heritage' },
];
const VEHICLE_TYPES = [
  { value: 'sedan', label: 'Sedan' },
  { value: 'suv', label: 'SUV' },
  { value: 'staria', label: 'Staria' },
  { value: 'gmc', label: 'GMC' },
  { value: 'hiace', label: 'Hiace' },
  { value: 'coaster', label: 'Coaster' },
  { value: 'bus', label: 'Bus' },
  { value: 'other', label: 'Lainnya' },
];

function slugify(val: string) {
  return val
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

interface TourPackageFormProps {
  initialData?: TourPackage | null;
  onSubmit: (payload: TourPackagePayload) => Promise<void>;
  onCancel: () => void;
  isSubmitting: boolean;
  submitLabel?: string;
}

export function TourPackageForm({
  initialData,
  onSubmit,
  onCancel,
  isSubmitting,
  submitLabel = 'Simpan Paket Tour',
}: TourPackageFormProps) {
  const uploadImage = useUploadTourImage();
  const coverInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState(initialData?.title || '');
  const [slug, setSlug] = useState(initialData?.slug || '');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(Boolean(initialData?.slug));
  const [city, setCity] = useState(initialData?.city || 'Makkah');
  const [category, setCategory] = useState(initialData?.category || 'city_tour');
  const [duration, setDuration] = useState(initialData?.duration || '4 - 5 Jam (Half Day)');
  const [pickupArea, setPickupArea] = useState(initialData?.pickupArea || '');
  const [shortDescription, setShortDescription] = useState(initialData?.shortDescription || '');
  const [description, setDescription] = useState(initialData?.description || '');
  const [coverImageUrl, setCoverImageUrl] = useState(initialData?.coverImageUrl || '');
  const [galleryUrls, setGalleryUrls] = useState<string[]>(initialData?.galleryUrls || []);
  const [newGalleryUrl, setNewGalleryUrl] = useState('');
  const [sortOrder, setSortOrder] = useState<number>(initialData?.sortOrder ?? 0);
  const [isFeatured, setIsFeatured] = useState<boolean>(initialData?.isFeatured ?? false);
  const [isActive, setIsActive] = useState<boolean>(initialData?.isActive ?? true);

  const [vehicles, setVehicles] = useState<TourPackageVehicle[]>(
    initialData?.vehicles?.length
      ? initialData.vehicles.map((v) => ({
          ...v,
          costPrice: String(v.costPrice ?? '0'),
          sellingPrice: String(v.sellingPrice ?? '0'),
          agentPrice: String(v.agentPrice ?? '0'),
        }))
      : [
          {
            vehicleType: 'sedan',
            vehicleName: 'Sedan / Toyota Camry',
            minPax: 1,
            maxPax: 3,
            pricingMode: 'per_vehicle',
            costPrice: '0',
            sellingPrice: '0',
            agentPrice: '0',
            currency: 'SAR',
            isActive: true,
          },
          {
            vehicleType: 'staria',
            vehicleName: 'Hyundai Staria / GMC Yukon',
            minPax: 4,
            maxPax: 7,
            pricingMode: 'per_vehicle',
            costPrice: '0',
            sellingPrice: '0',
            agentPrice: '0',
            currency: 'SAR',
            isActive: true,
          },
        ]
  );

  const [addons, setAddons] = useState<TourPackageAddon[]>(
    initialData?.addons?.length
      ? initialData.addons.map((a) => ({
          ...a,
          costPrice: String(a.costPrice ?? '0'),
          sellingPrice: String(a.sellingPrice ?? '0'),
          agentPrice: String(a.agentPrice ?? '0'),
        }))
      : []
  );

  const [highlights, setHighlights] = useState<string[]>(
    initialData?.highlights?.length ? initialData.highlights : ['']
  );
  const [itinerary, setItinerary] = useState<TourItineraryStep[]>(
    initialData?.itinerary?.length
      ? initialData.itinerary
      : [{ title: '', duration: '', description: '' }]
  );
  const [included, setIncluded] = useState<string[]>(
    initialData?.included?.length ? initialData.included : ['']
  );
  const [excluded, setExcluded] = useState<string[]>(
    initialData?.excluded?.length ? initialData.excluded : ['']
  );
  const [notes, setNotes] = useState<string[]>(
    initialData?.notes?.length ? initialData.notes : ['']
  );

  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingGallery, setUploadingGallery] = useState(false);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugManuallyEdited) {
      setSlug(slugify(value));
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingCover(true);
      const url = await uploadImage.mutateAsync(file);
      setCoverImageUrl(url);
      toast.success('Foto cover berhasil diunggah.');
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengunggah foto cover.');
    } finally {
      setUploadingCover(false);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    try {
      setUploadingGallery(true);
      const uploaded: string[] = [];
      for (const file of files) {
        const url = await uploadImage.mutateAsync(file);
        uploaded.push(url);
      }
      setGalleryUrls((prev) => [...prev, ...uploaded]);
      toast.success(`${uploaded.length} foto galeri berhasil diunggah.`);
    } catch (err: any) {
      toast.error(err?.message || 'Gagal mengunggah foto galeri.');
    } finally {
      setUploadingGallery(false);
      if (galleryInputRef.current) galleryInputRef.current.value = '';
    }
  };

  const handleAddGalleryUrl = () => {
    const trimmed = newGalleryUrl.trim();
    if (!trimmed) return;
    setGalleryUrls((prev) => [...prev, trimmed]);
    setNewGalleryUrl('');
  };

  const updateList = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number,
    value: string
  ) => {
    setter((prev) => prev.map((item, idx) => (idx === index ? value : item)));
  };

  const removeFromList = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    index: number
  ) => {
    setter((prev) => (prev.length <= 1 ? [''] : prev.filter((_, idx) => idx !== index)));
  };

  const moveItinerary = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= itinerary.length) return;
    setItinerary((prev) => {
      const next = [...prev];
      const temp = next[index]!;
      next[index] = next[target]!;
      next[target] = temp;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !city.trim() || !duration.trim()) {
      toast.error('Judul paket, kota, dan durasi wajib diisi.');
      return;
    }

    const validVehicles = vehicles.filter((v) => v.vehicleName.trim().length > 0);
    if (validVehicles.length === 0) {
      toast.error('Minimal harus ada 1 opsi kendaraan.');
      return;
    }

    const payload: TourPackagePayload = {
      title: title.trim(),
      slug: slug.trim() || slugify(title),
      shortDescription: shortDescription.trim(),
      description: description.trim(),
      city: city.trim(),
      category,
      duration: duration.trim(),
      pickupArea: pickupArea.trim(),
      coverImageUrl: coverImageUrl.trim() || null,
      galleryUrls: galleryUrls.map((u) => u.trim()).filter(Boolean),
      highlights: highlights.map((h) => h.trim()).filter(Boolean),
      itinerary: itinerary
        .map((step) => ({
          title: step.title.trim(),
          duration: step.duration?.trim() || undefined,
          description: step.description?.trim() || undefined,
        }))
        .filter((step) => step.title.length > 0),
      included: included.map((i) => i.trim()).filter(Boolean),
      excluded: excluded.map((ex) => ex.trim()).filter(Boolean),
      notes: notes.map((n) => n.trim()).filter(Boolean),
      isFeatured,
      isActive,
      sortOrder: Number(sortOrder) || 0,
      vehicles: validVehicles.map((v) => ({
        ...v,
        vehicleName: v.vehicleName.trim(),
        minPax: Math.max(1, Number(v.minPax) || 1),
        maxPax: Math.max(1, Number(v.maxPax) || 4),
        costPrice: Number(v.costPrice) || 0,
        sellingPrice: Number(v.sellingPrice) || 0,
        agentPrice: Number(v.agentPrice) || 0,
        currency: v.currency || 'SAR',
      })),
      addons: addons
        .filter((a) => a.name.trim().length > 0)
        .map((a) => ({
          ...a,
          name: a.name.trim(),
          description: a.description?.trim() || '',
          costPrice: Number(a.costPrice) || 0,
          sellingPrice: Number(a.sellingPrice) || 0,
          agentPrice: Number(a.agentPrice) || 0,
          currency: a.currency || 'SAR',
        })),
    };

    await onSubmit(payload);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8 max-w-5xl pb-12">
      {/* Section 1: Informasi Umum */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-zinc-900">1. Informasi Umum Paket</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Identitas paket tour, kota keberangkatan, dan durasi.</p>
          </div>
          <div className="flex items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isFeatured}
                onChange={(e) => setIsFeatured(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Tampilkan Unggulan
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Paket Aktif
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              Judul Paket <span className="text-rose-500">*</span>
            </label>
            <Input
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              placeholder="Contoh: City Tour Makkah"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              URL Slug <span className="text-rose-500">*</span>
            </label>
            <Input
              value={slug}
              onChange={(e) => {
                setSlugManuallyEdited(true);
                setSlug(e.target.value);
              }}
              placeholder="city-tour-makkah"
              className="font-mono text-xs"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Kota</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full h-10 px-3 border border-input rounded-md bg-white text-sm"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Kategori</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 border border-input rounded-md bg-white text-sm"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-zinc-700 mb-1.5">
              Durasi <span className="text-rose-500">*</span>
            </label>
            <Input
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="Contoh: 4 - 5 Jam (Half Day)"
              required
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Area Penjemputan</label>
              <Input
                value={pickupArea}
                onChange={(e) => setPickupArea(e.target.value)}
                placeholder="Hotel Area Makkah"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Urutan</label>
              <Input
                type="number"
                value={sortOrder}
                onChange={(e) => setSortOrder(parseInt(e.target.value, 10) || 0)}
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Ringkasan Singkat (Tampil di Kartu Katalog)</label>
          <textarea
            rows={2}
            value={shortDescription}
            onChange={(e) => setShortDescription(e.target.value)}
            placeholder="Ringkasan 1-2 kalimat tentang rute dan daya tarik paket."
            className="w-full px-3 py-2 border border-input rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-zinc-900"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-zinc-700 mb-1.5">Deskripsi Lengkap</label>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Penjelasan menyeluruh mengenai pengalaman dan keistimewaan paket tour ini."
            className="w-full px-3 py-2 border border-input rounded-md text-sm focus:outline-none focus:ring-1 focus:ring-zinc-900"
          />
        </div>
      </section>

      {/* Section 2: Media & Foto */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-5">
        <div className="border-b border-zinc-100 pb-3">
          <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-zinc-600" />
            2. Media & Galeri Foto
          </h2>
          <p className="text-xs text-zinc-500 mt-0.5">Unggah foto ke penyimpanan MinIO atau masukkan URL gambar langsung.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-700">Foto Utama (Cover)</label>
            <div className="flex gap-2">
              <Input
                value={coverImageUrl}
                onChange={(e) => setCoverImageUrl(e.target.value)}
                placeholder="https://... atau unggah file"
              />
              <input
                ref={coverInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleCoverUpload}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
              >
                {uploadingCover ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4 mr-1.5" />}
                Upload
              </Button>
            </div>
            {coverImageUrl && (
              <div className="relative rounded-lg overflow-hidden border border-zinc-200 bg-zinc-50 aspect-[16/9]">
                <img src={coverImageUrl} alt="Preview Cover" className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => setCoverImageUrl('')}
                  className="absolute top-2 right-2 bg-white/90 text-rose-600 p-1.5 rounded-md shadow-sm hover:bg-white"
                  title="Hapus cover"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <label className="block text-xs font-semibold text-zinc-700">Galeri Foto Tambahan</label>
            <div className="flex gap-2">
              <Input
                value={newGalleryUrl}
                onChange={(e) => setNewGalleryUrl(e.target.value)}
                placeholder="Tempel URL foto lalu klik Tambah"
              />
              <Button type="button" variant="outline" onClick={handleAddGalleryUrl}>
                Tambah
              </Button>
              <input
                ref={galleryInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handleGalleryUpload}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploadingGallery}
                onClick={() => galleryInputRef.current?.click()}
              >
                {uploadingGallery ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              </Button>
            </div>
            {galleryUrls.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {galleryUrls.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative rounded-md overflow-hidden border border-zinc-200 aspect-[4/3] bg-zinc-50">
                    <img src={url} alt={`Galeri ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setGalleryUrls((prev) => prev.filter((_, i) => i !== idx))}
                      className="absolute top-1 right-1 bg-white/90 text-rose-600 p-1 rounded shadow-sm hover:bg-white"
                      title="Hapus foto"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Section 3: Kendaraan & Harga */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
              <Car className="h-4 w-4 text-zinc-600" />
              3. Opsi Kendaraan & Harga (SAR)
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Atur harga modal (internal), harga jual direct, dan harga khusus agen. Isi 0 jika ingin tampil sebagai "Tanya Admin".
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setVehicles((prev) => [
                ...prev,
                {
                  vehicleType: 'hiace',
                  vehicleName: '',
                  minPax: 1,
                  maxPax: 10,
                  pricingMode: 'per_vehicle',
                  costPrice: '0',
                  sellingPrice: '0',
                  agentPrice: '0',
                  currency: 'SAR',
                  isActive: true,
                },
              ])
            }
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Tambah Kendaraan
          </Button>
        </div>

        <div className="space-y-3">
          {vehicles.map((v, idx) => (
            <div key={idx} className="p-4 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Tipe</label>
                  <select
                    value={v.vehicleType}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, vehicleType: e.target.value } : item))
                      )
                    }
                    className="w-full h-9 px-2 border border-input rounded-md bg-white text-xs"
                  >
                    {VEHICLE_TYPES.map((vt) => (
                      <option key={vt.value} value={vt.value}>
                        {vt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Nama Armada</label>
                  <Input
                    value={v.vehicleName}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, vehicleName: e.target.value } : item))
                      )
                    }
                    placeholder="Contoh: GMC Yukon / Staria"
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Min Pax</label>
                  <Input
                    type="number"
                    min={1}
                    value={v.minPax}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, minPax: parseInt(e.target.value, 10) || 1 } : item))
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Max Pax</label>
                  <Input
                    type="number"
                    min={1}
                    value={v.maxPax}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, maxPax: parseInt(e.target.value, 10) || 1 } : item))
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Mode Harga</label>
                  <select
                    value={v.pricingMode}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, pricingMode: e.target.value as 'per_vehicle' | 'per_pax' } : item
                        )
                      )
                    }
                    className="w-full h-9 px-2 border border-input rounded-md bg-white text-xs"
                  >
                    <option value="per_vehicle">Per Kendaraan</option>
                    <option value="per_pax">Per Pax</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Modal (SAR)</label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={v.costPrice}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, costPrice: e.target.value } : item))
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Direct (SAR)</label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={v.sellingPrice}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, sellingPrice: e.target.value } : item))
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Agen (SAR)</label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={v.agentPrice}
                    onChange={(e) =>
                      setVehicles((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, agentPrice: e.target.value } : item))
                      )
                    }
                    className="h-9 text-xs bg-white"
                  />
                </div>
                <div className="md:col-span-3 flex items-center justify-between gap-2 pb-1">
                  <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={v.isActive}
                      onChange={(e) =>
                        setVehicles((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, isActive: e.target.checked } : item))
                        )
                      }
                    />
                    Aktif
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setVehicles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 h-8 px-2"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 4: Add-ons */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-zinc-600" />
              4. Layanan Tambahan (Add-ons)
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">Opsional, misalnya Muthawwif, Makan Siang, atau Tiket Wisata.</p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setAddons((prev) => [
                ...prev,
                {
                  name: '',
                  description: '',
                  pricingMode: 'per_group',
                  costPrice: '0',
                  sellingPrice: '0',
                  agentPrice: '0',
                  currency: 'SAR',
                  isActive: true,
                },
              ])
            }
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Tambah Add-on
          </Button>
        </div>

        {addons.length === 0 ? (
          <p className="text-xs text-zinc-400 py-2">Belum ada add-on. Klik "Tambah Add-on" bila dibutuhkan.</p>
        ) : (
          <div className="space-y-3">
            {addons.map((a, idx) => (
              <div key={idx} className="p-4 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Nama Add-on</label>
                    <Input
                      value={a.name}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                        )
                      }
                      placeholder="Contoh: Muthawwif Berbahasa Indonesia"
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Deskripsi Singkat</label>
                    <Input
                      value={a.description || ''}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, description: e.target.value } : item))
                        )
                      }
                      placeholder="Keterangan singkat add-on"
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Hitungan</label>
                    <select
                      value={a.pricingMode}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, pricingMode: e.target.value as 'per_group' | 'per_pax' } : item
                          )
                        )
                      }
                      className="w-full h-9 px-2 border border-input rounded-md bg-white text-xs"
                    >
                      <option value="per_group">Per Grup</option>
                      <option value="per_pax">Per Pax</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Modal (SAR)</label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={a.costPrice}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, costPrice: e.target.value } : item))
                        )
                      }
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Direct (SAR)</label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={a.sellingPrice}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, sellingPrice: e.target.value } : item))
                        )
                      }
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-semibold text-zinc-600 mb-1">Harga Agen (SAR)</label>
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={a.agentPrice}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, agentPrice: e.target.value } : item))
                        )
                      }
                      className="h-9 text-xs bg-white"
                    />
                  </div>
                  <div className="md:col-span-3 flex items-center justify-between pb-1">
                    <label className="inline-flex items-center gap-1.5 text-xs text-zinc-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={a.isActive}
                        onChange={(e) =>
                          setAddons((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, isActive: e.target.checked } : item))
                          )
                        }
                      />
                      Aktif
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setAddons((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 h-8 px-2"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 5: Highlights & Itinerary */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-6">
        <div className="border-b border-zinc-100 pb-3">
          <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
            <MapPin className="h-4 w-4 text-zinc-600" />
            5. Highlights & Itinerary Perjalanan
          </h2>
        </div>

        {/* Highlights */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-zinc-700">Highlights Utama (Destinasi Singkat)</label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setHighlights((prev) => [...prev, ''])}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Tambah Poin
            </Button>
          </div>
          {highlights.map((item, idx) => (
            <div key={idx} className="flex gap-2">
              <Input
                value={item}
                onChange={(e) => updateList(setHighlights, idx, e.target.value)}
                placeholder="Contoh: Jabal Rahmah & Padang Arafah"
                className="h-9 text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeFromList(setHighlights, idx)}
                className="text-zinc-400 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>

        {/* Itinerary */}
        <div className="space-y-3 pt-2 border-t border-zinc-100">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-zinc-700">Urutan Rencana Perjalanan (Itinerary)</label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setItinerary((prev) => [...prev, { title: '', duration: '', description: '' }])}
            >
              <Plus className="h-3.5 w-3.5 mr-1" />
              Tambah Tahap
            </Button>
          </div>
          {itinerary.map((step, idx) => (
            <div key={idx} className="p-3.5 rounded-lg border border-zinc-200 bg-zinc-50/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-500">Tahap {idx + 1}</span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={idx === 0}
                    onClick={() => moveItinerary(idx, -1)}
                    className="h-7 w-7 p-0"
                    title="Naikkan"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={idx === itinerary.length - 1}
                    onClick={() => moveItinerary(idx, 1)}
                    className="h-7 w-7 p-0"
                    title="Turunkan"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setItinerary((prev) =>
                        prev.length <= 1 ? [{ title: '', duration: '', description: '' }] : prev.filter((_, i) => i !== idx)
                      )
                    }
                    className="h-7 w-7 p-0 text-rose-600"
                    title="Hapus tahap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <Input
                  value={step.title}
                  onChange={(e) =>
                    setItinerary((prev) =>
                      prev.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s))
                    )
                  }
                  placeholder="Nama lokasi / tahap"
                  className="md:col-span-2 h-9 text-xs bg-white"
                />
                <Input
                  value={step.duration || ''}
                  onChange={(e) =>
                    setItinerary((prev) =>
                      prev.map((s, i) => (i === idx ? { ...s, duration: e.target.value } : s))
                    )
                  }
                  placeholder="Estimasi durasi (mis. 45 menit)"
                  className="h-9 text-xs bg-white"
                />
              </div>
              <Input
                value={step.description || ''}
                onChange={(e) =>
                  setItinerary((prev) =>
                    prev.map((s, i) => (i === idx ? { ...s, description: e.target.value } : s))
                  )
                }
                placeholder="Deskripsi singkat kegiatan di titik ini"
                className="h-9 text-xs bg-white"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Section 6: Included, Excluded & Notes */}
      <section className="bg-white border border-[#e5e7eb] rounded-xl p-6 space-y-6">
        <div className="border-b border-zinc-100 pb-3">
          <h2 className="text-base font-bold text-zinc-900">6. Benefit, Harga Belum Termasuk & Catatan</h2>
          <p className="text-xs text-zinc-500 mt-0.5">
            Rincian transparan yang tampil berdampingan di halaman detail paket customer.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Included */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Sudah Termasuk (Benefit)
              </label>
              <Button type="button" variant="outline" size="sm" onClick={() => setIncluded((p) => [...p, ''])}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                Tambah
              </Button>
            </div>
            {included.map((item, idx) => (
              <div key={idx} className="flex gap-2">
                <Input
                  value={item}
                  onChange={(e) => updateList(setIncluded, idx, e.target.value)}
                  placeholder="Contoh: Armada privat ber-AC & BBM"
                  className="h-9 text-xs"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeFromList(setIncluded, idx)}
                  className="text-zinc-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>

          {/* Excluded */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                <XCircle className="h-3.5 w-3.5" />
                Harga Belum Termasuk
              </label>
              <Button type="button" variant="outline" size="sm" onClick={() => setExcluded((p) => [...p, ''])}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                Tambah
              </Button>
            </div>
            {excluded.map((item, idx) => (
              <div key={idx} className="flex gap-2">
                <Input
                  value={item}
                  onChange={(e) => updateList(setExcluded, idx, e.target.value)}
                  placeholder="Contoh: Makan siang & tiket objek wisata berbayar"
                  className="h-9 text-xs"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeFromList(setExcluded, idx)}
                  className="text-zinc-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>

        {/* Notes */}
        <div className="space-y-2.5 pt-2 border-t border-zinc-100">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-amber-700 flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5" />
              Catatan Penting & Ketentuan
            </label>
            <Button type="button" variant="outline" size="sm" onClick={() => setNotes((p) => [...p, ''])}>
              <Plus className="h-3.5 w-3.5 mr-1" />
              Tambah Catatan
            </Button>
          </div>
          {notes.map((item, idx) => (
            <div key={idx} className="flex gap-2">
              <Input
                value={item}
                onChange={(e) => updateList(setNotes, idx, e.target.value)}
                placeholder="Contoh: Disarankan berangkat pukul 07.00 WAS."
                className="h-9 text-xs"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeFromList(setNotes, idx)}
                className="text-zinc-400 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Submit Bar */}
      <div className="flex items-center justify-end gap-3 pt-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          Batal
        </Button>
        <Button type="submit" disabled={isSubmitting} className="bg-[#111111] hover:bg-zinc-800 text-white">
          {isSubmitting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
