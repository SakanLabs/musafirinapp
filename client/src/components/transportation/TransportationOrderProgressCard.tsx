import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Check, ArrowRight, Loader2, Clock, ChevronDown, ChevronUp, FileText, Save } from 'lucide-react';
import {
  TRANSPORTATION_ORDER_PROGRESS_STEPS,
  getTransportOrderProgressMeta,
  getTransportOrderProgressStatus,
  useUpdateTransportationOrderProgress,
  type TransportationBookingMeta,
  type TransportationOrderProgressStatus,
} from '@/lib/queries/transportationBookings';

interface TransportationOrderProgressCardProps {
  bookingId: number | string;
  meta?: TransportationBookingMeta | null;
}

function formatProgressTimestamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function TransportationOrderProgressCard({
  bookingId,
  meta,
}: TransportationOrderProgressCardProps) {
  const updateProgress = useUpdateTransportationOrderProgress();
  const currentStatus = getTransportOrderProgressStatus(meta);
  const currentMeta = getTransportOrderProgressMeta(currentStatus);
  const savedSyarikahInv = meta?.orderProgress?.syarikahInvoiceNumber || '';

  const [syarikahInvoiceNumber, setSyarikahInvoiceNumber] = useState(savedSyarikahInv);
  const [notes, setNotes] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    setSyarikahInvoiceNumber(savedSyarikahInv);
  }, [savedSyarikahInv]);

  const currentStepIndex = TRANSPORTATION_ORDER_PROGRESS_STEPS.findIndex(
    (s) => s.value === currentStatus
  );
  const nextStep =
    currentStepIndex < TRANSPORTATION_ORDER_PROGRESS_STEPS.length - 1
      ? TRANSPORTATION_ORDER_PROGRESS_STEPS[currentStepIndex + 1]
      : null;

  const handleUpdate = async (
    targetStatus: TransportationOrderProgressStatus,
    requireInvoiceHint = false
  ) => {
    const trimmedInv = syarikahInvoiceNumber.trim();
    if (requireInvoiceHint && targetStatus === 'ordered_to_syarikah' && !trimmedInv) {
      toast.error('Masukkan Nomor Invoice Syarikah terlebih dahulu sebelum menandai Sudah di Order ke Syarikah.');
      return;
    }

    setUpdatingStatus(targetStatus);
    try {
      await updateProgress.mutateAsync({
        id: bookingId,
        status: targetStatus,
        syarikahInvoiceNumber: trimmedInv,
        notes: notes.trim() || undefined,
      });
      const stepMeta = getTransportOrderProgressMeta(targetStatus);
      toast.success(`Status order diperbarui ke "${stepMeta.label}"`);
      setNotes('');
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal memperbarui status order';
      toast.error(msg);
    } finally {
      setUpdatingStatus(null);
    }
  };

  const handleSaveInvoiceNumberOnly = async () => {
    const trimmedInv = syarikahInvoiceNumber.trim();
    if (!trimmedInv) {
      toast.error('Nomor Invoice Syarikah tidak boleh kosong');
      return;
    }
    const targetStatus: TransportationOrderProgressStatus =
      currentStatus === 'belum_diorder' ? 'ordered_to_syarikah' : currentStatus;
    await handleUpdate(targetStatus, false);
  };

  const history = meta?.orderProgress?.history || [];
  const isInvoiceDirty = syarikahInvoiceNumber.trim() !== savedSyarikahInv;

  return (
    <div className="border border-[#e5e7eb] rounded-xl bg-white shadow-none overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-bold text-[#111111] uppercase tracking-wider">
              Status Order ke Syarikah
            </h2>
            <Badge
              variant="outline"
              className={`text-[11px] font-semibold py-0.5 px-2.5 rounded-full shadow-none ${currentMeta.badgeClass}`}
            >
              {currentMeta.label}
            </Badge>
            {meta?.orderProgress?.updatedAt && (
              <span className="text-[11px] text-zinc-400">
                Update: {formatProgressTimestamp(meta.orderProgress.updatedAt)}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-500 mt-0.5">
            Catat nomor invoice syarikah dan pantau progres orderan hingga selesai.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowHistory((v) => !v)}
              className="h-8 px-2.5 text-xs font-medium text-zinc-600 hover:text-zinc-900"
            >
              <Clock className="h-3.5 w-3.5 mr-1.5" />
              <span>Riwayat ({history.length})</span>
              {showHistory ? (
                <ChevronUp className="h-3.5 w-3.5 ml-1" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 ml-1" />
              )}
            </Button>
          )}
          {nextStep && (
            <Button
              type="button"
              size="sm"
              disabled={updateProgress.isPending}
              onClick={() => handleUpdate(nextStep.value, true)}
              className="h-8 px-3 bg-[#111111] hover:bg-[#242424] text-white text-xs font-semibold rounded-md shadow-none"
            >
              {updatingStatus === nextStep.value ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
              ) : (
                <ArrowRight className="h-3.5 w-3.5 mr-1.5" />
              )}
              <span>Lanjut: {nextStep.label}</span>
            </Button>
          )}
        </div>
      </div>

      <div className="p-6 space-y-4">
        {/* 3-Step Visual Stepper */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {TRANSPORTATION_ORDER_PROGRESS_STEPS.map((step, idx) => {
            const isCompleted = currentStepIndex > idx;
            const isCurrent = currentStepIndex === idx;
            const isUpdatingThis = updatingStatus === step.value;

            return (
              <button
                key={step.value}
                type="button"
                disabled={updateProgress.isPending || isCurrent}
                onClick={() => handleUpdate(step.value, true)}
                className={`text-left p-3 rounded-lg border transition-all flex flex-col justify-between gap-2 ${
                  isCurrent
                    ? 'border-[#111111] bg-zinc-900 text-white shadow-xs cursor-default'
                    : isCompleted
                      ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-50 cursor-pointer'
                      : 'border-[#e5e7eb] bg-white text-zinc-600 hover:border-zinc-400 hover:bg-zinc-50 cursor-pointer'
                } disabled:opacity-90`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`h-5 w-5 rounded-full text-[10px] font-bold inline-flex items-center justify-center ${
                      isCurrent
                        ? 'bg-white text-zinc-900'
                        : isCompleted
                          ? 'bg-emerald-600 text-white'
                          : 'bg-zinc-100 text-zinc-500'
                    }`}
                  >
                    {isUpdatingThis ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : isCompleted ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      step.step
                    )}
                  </span>
                  {isCurrent && (
                    <span className="text-[9px] uppercase tracking-wider font-semibold text-zinc-300">
                      Aktif
                    </span>
                  )}
                </div>
                <span
                  className={`text-xs font-semibold leading-snug ${
                    isCurrent ? 'text-white' : isCompleted ? 'text-emerald-900' : 'text-zinc-800'
                  }`}
                >
                  {step.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Nomor Invoice Syarikah + Catatan */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div>
            <label
              htmlFor={`syarikah-inv-${bookingId}`}
              className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5"
            >
              Nomor Invoice Syarikah
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <FileText className="h-3.5 w-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  id={`syarikah-inv-${bookingId}`}
                  value={syarikahInvoiceNumber}
                  onChange={(e) => setSyarikahInvoiceNumber(e.target.value)}
                  placeholder="Contoh: SYR-INV-2026-0012"
                  className="h-9 pl-8 text-xs font-mono border-[#e5e7eb] rounded-md bg-white focus-visible:ring-0 focus-visible:border-[#111111]"
                />
              </div>
              {isInvoiceDirty && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={updateProgress.isPending}
                  onClick={handleSaveInvoiceNumberOnly}
                  className="h-9 px-3 border-[#e5e7eb] text-xs font-semibold text-zinc-800 hover:bg-zinc-50 shrink-0"
                >
                  <Save className="h-3.5 w-3.5 mr-1" />
                  Simpan
                </Button>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor={`syarikah-notes-${bookingId}`}
              className="block text-[10px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5"
            >
              Catatan Update (Opsional)
            </label>
            <Input
              id={`syarikah-notes-${bookingId}`}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan tambahan saat update status..."
              className="h-9 text-xs border-[#e5e7eb] rounded-md bg-zinc-50/60 focus-visible:ring-0 focus-visible:border-[#111111]"
            />
          </div>
        </div>

        {/* Collapsible History */}
        {showHistory && history.length > 0 && (
          <div className="pt-4 border-t border-zinc-200 space-y-2">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Riwayat Status Order Syarikah
            </h4>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {history.map((item, idx) => {
                const stepMeta = getTransportOrderProgressMeta(item.status);
                return (
                  <div
                    key={`${item.updatedAt}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-zinc-50 border border-zinc-100 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-semibold py-0 px-1.5 shadow-none ${stepMeta.badgeClass}`}
                      >
                        {stepMeta.label}
                      </Badge>
                      {item.syarikahInvoiceNumber && (
                        <span className="font-mono text-[11px] bg-white border border-zinc-200 px-1.5 py-0.5 rounded text-zinc-700">
                          Inv: {item.syarikahInvoiceNumber}
                        </span>
                      )}
                      {item.notes && <span className="text-zinc-600">{item.notes}</span>}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {item.updatedBy ? `${item.updatedBy} · ` : ''}
                      {formatProgressTimestamp(item.updatedAt)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
