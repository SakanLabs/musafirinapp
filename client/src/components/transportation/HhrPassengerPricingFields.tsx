import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { HhrPassengersMeta, TransportationRouteMeta } from '@/lib/queries/transportationBookings';

export interface HhrPassengerFormState {
  adults: string;
  children: string;
  infants: string;
  adultPrice: string;
  childPrice: string;
  infantPrice: string;
}

export const EMPTY_HHR_PASSENGERS: HhrPassengerFormState = {
  adults: '',
  children: '',
  infants: '',
  adultPrice: '',
  childPrice: '',
  infantPrice: '',
};

export function fromHhrMeta(meta?: TransportationRouteMeta | null): HhrPassengerFormState {
  const p = meta?.hhrPassengers;
  if (!p) return { ...EMPTY_HHR_PASSENGERS };
  return {
    adults: p.adults > 0 ? String(p.adults) : '',
    children: p.children > 0 ? String(p.children) : '',
    infants: p.infants > 0 ? String(p.infants) : '',
    adultPrice: p.adults > 0 && p.adultPrice !== undefined ? String(p.adultPrice) : '',
    childPrice: p.children > 0 && p.childPrice !== undefined ? String(p.childPrice) : '',
    infantPrice: p.infants > 0 && p.infantPrice !== undefined ? String(p.infantPrice) : '',
  };
}

export function computeHhrTotal(p: HhrPassengerFormState): number {
  const adults = Math.max(0, parseInt(p.adults, 10) || 0);
  const children = Math.max(0, parseInt(p.children, 10) || 0);
  const infants = Math.max(0, parseInt(p.infants, 10) || 0);
  const adultPrice = adults > 0 ? parseFloat(p.adultPrice) || 0 : 0;
  const childPrice = children > 0 ? parseFloat(p.childPrice) || 0 : 0;
  const infantPrice = infants > 0 ? parseFloat(p.infantPrice) || 0 : 0;
  return Number((adults * adultPrice + children * childPrice + infants * infantPrice).toFixed(2));
}

export function toHhrMeta(p: HhrPassengerFormState): TransportationRouteMeta {
  const adults = Math.max(0, parseInt(p.adults, 10) || 0);
  const children = Math.max(0, parseInt(p.children, 10) || 0);
  const infants = Math.max(0, parseInt(p.infants, 10) || 0);
  return {
    hhrPassengers: {
      adults,
      children,
      infants,
      adultPrice: adults > 0 ? parseFloat(p.adultPrice) || 0 : 0,
      childPrice: children > 0 ? parseFloat(p.childPrice) || 0 : 0,
      infantPrice: infants > 0 ? parseFloat(p.infantPrice) || 0 : 0,
    },
  };
}

export function formatHhrPassengersSummary(p?: HhrPassengersMeta | null): string {
  if (!p) return '';
  const parts: string[] = [];
  if (p.adults > 0) parts.push(`${p.adults} Dewasa`);
  if (p.children > 0) parts.push(`${p.children} Anak`);
  if (p.infants > 0) parts.push(`${p.infants} Bayi`);
  return parts.join(', ');
}

interface HhrPassengerPricingFieldsProps {
  routeId: string | number;
  value: HhrPassengerFormState;
  onChange: (next: HhrPassengerFormState) => void;
  error?: string;
}

export function HhrPassengerPricingFields({
  routeId,
  value,
  onChange,
  error,
}: HhrPassengerPricingFieldsProps) {
  const adultsCount = Math.max(0, parseInt(value.adults, 10) || 0);
  const childrenCount = Math.max(0, parseInt(value.children, 10) || 0);
  const infantsCount = Math.max(0, parseInt(value.infants, 10) || 0);

  const activeTypes: Array<{
    key: 'adultPrice' | 'childPrice' | 'infantPrice';
    label: string;
    count: number;
    priceVal: string;
  }> = [];

  if (adultsCount > 0) {
    activeTypes.push({
      key: 'adultPrice',
      label: 'Harga Dewasa / Pax (SAR) *',
      count: adultsCount,
      priceVal: value.adultPrice,
    });
  }
  if (childrenCount > 0) {
    activeTypes.push({
      key: 'childPrice',
      label: 'Harga Anak / Pax (SAR) *',
      count: childrenCount,
      priceVal: value.childPrice,
    });
  }
  if (infantsCount > 0) {
    activeTypes.push({
      key: 'infantPrice',
      label: 'Harga Bayi / Pax (SAR) *',
      count: infantsCount,
      priceVal: value.infantPrice,
    });
  }

  const total = computeHhrTotal(value);

  const handleFieldChange = (field: keyof HhrPassengerFormState, raw: string) => {
    const next: HhrPassengerFormState = { ...value, [field]: raw };
    // Clear corresponding unit price if count is cleared back to empty/0
    if (field === 'adults' && (!raw || parseInt(raw, 10) <= 0)) next.adultPrice = '';
    if (field === 'children' && (!raw || parseInt(raw, 10) <= 0)) next.childPrice = '';
    if (field === 'infants' && (!raw || parseInt(raw, 10) <= 0)) next.infantPrice = '';
    onChange(next);
  };

  return (
    <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-800">
            Penumpang & Harga Tiket HHR Train
          </p>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            Input harga akan muncul otomatis sesuai tipe penumpang yang diisi.
          </p>
        </div>
        {activeTypes.length > 0 && (
          <div className="text-right">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 block">
              Total Rute HHR
            </span>
            <span className="text-sm font-bold font-mono text-zinc-950">
              {total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SAR
            </span>
          </div>
        )}
      </div>

      {/* Passenger Counts: Dewasa, Anak, Bayi */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <Label
            htmlFor={`hhr-adults-${routeId}`}
            className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1.5"
          >
            Total Dewasa
          </Label>
          <Input
            id={`hhr-adults-${routeId}`}
            type="number"
            min="0"
            step="1"
            value={value.adults}
            onChange={(e) => handleFieldChange('adults', e.target.value)}
            placeholder="0"
            className="h-10 border-[#e5e7eb] rounded-md bg-white focus-visible:ring-[#111111] focus-visible:border-[#111111]"
          />
        </div>
        <div>
          <Label
            htmlFor={`hhr-children-${routeId}`}
            className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1.5"
          >
            Total Anak
          </Label>
          <Input
            id={`hhr-children-${routeId}`}
            type="number"
            min="0"
            step="1"
            value={value.children}
            onChange={(e) => handleFieldChange('children', e.target.value)}
            placeholder="0"
            className="h-10 border-[#e5e7eb] rounded-md bg-white focus-visible:ring-[#111111] focus-visible:border-[#111111]"
          />
        </div>
        <div>
          <Label
            htmlFor={`hhr-infants-${routeId}`}
            className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1.5"
          >
            Total Bayi
          </Label>
          <Input
            id={`hhr-infants-${routeId}`}
            type="number"
            min="0"
            step="1"
            value={value.infants}
            onChange={(e) => handleFieldChange('infants', e.target.value)}
            placeholder="0"
            className="h-10 border-[#e5e7eb] rounded-md bg-white focus-visible:ring-[#111111] focus-visible:border-[#111111]"
          />
        </div>
      </div>

      {/* Conditional Price Inputs */}
      {activeTypes.length > 0 ? (
        <div
          className={
            activeTypes.length === 1
              ? 'grid grid-cols-1 max-w-sm gap-4 pt-2 border-t border-zinc-200/80'
              : activeTypes.length === 2
                ? 'grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-200/80'
                : 'grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-zinc-200/80'
          }
        >
          {activeTypes.map((t) => {
            const unitPrice = parseFloat(t.priceVal) || 0;
            const sub = t.count * unitPrice;
            return (
              <div key={t.key}>
                <Label
                  htmlFor={`hhr-${t.key}-${routeId}`}
                  className="block text-xs font-semibold text-zinc-700 uppercase tracking-wider mb-1.5"
                >
                  {t.label}
                </Label>
                <Input
                  id={`hhr-${t.key}-${routeId}`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={t.priceVal}
                  onChange={(e) => handleFieldChange(t.key, e.target.value)}
                  placeholder="0.00"
                  required
                  className="h-10 border-[#e5e7eb] rounded-md bg-white focus-visible:ring-[#111111] focus-visible:border-[#111111]"
                />
                <p className="text-[11px] text-zinc-500 font-mono mt-1">
                  {t.count} pax × {unitPrice.toFixed(2)} ={' '}
                  <span className="font-semibold text-zinc-800">{sub.toFixed(2)} SAR</span>
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="pt-2 border-t border-zinc-200/80 text-xs text-zinc-500 italic">
          Isi minimal satu jumlah penumpang (Dewasa, Anak, atau Bayi) di atas untuk menampilkan input harga tiket.
        </div>
      )}

      {error && <p className="text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
