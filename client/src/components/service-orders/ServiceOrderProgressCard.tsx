import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Check, ArrowRight, Loader2, Clock, ChevronDown, ChevronUp } from 'lucide-react';
import {
  getProgressStepsForService,
  getProgressStepMeta,
  getServiceOrderProgressStatus,
  useUpdateServiceOrderProgress,
  type ProductType,
  type ServiceOrderProgressStatus,
  type VisaMeta,
} from '@/lib/queries/serviceOrders';

interface ServiceOrderProgressCardProps {
  serviceOrderId: number | string;
  productType: ProductType;
  meta?: VisaMeta | null;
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

export function ServiceOrderProgressCard({
  serviceOrderId,
  productType,
  meta,
}: ServiceOrderProgressCardProps) {
  const updateProgress = useUpdateServiceOrderProgress();
  const [notesByService, setNotesByService] = useState<Record<'visa' | 'siskopatuh', string>>({
    visa: '',
    siskopatuh: '',
  });
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const trackedServices: Array<{ key: 'visa' | 'siskopatuh'; label: string }> =
    productType === 'visa_siskopatuh'
      ? [
          { key: 'visa', label: 'Progress Visa Umrah' },
          { key: 'siskopatuh', label: 'Progress SISKOPATUH' },
        ]
      : productType === 'siskopatuh'
        ? [{ key: 'siskopatuh', label: 'Progress SISKOPATUH' }]
        : [{ key: 'visa', label: 'Progress Visa Umrah' }];

  const handleSetStatus = async (
    service: 'visa' | 'siskopatuh',
    nextStatus: ServiceOrderProgressStatus
  ) => {
    const key = `${service}:${nextStatus}`;
    setUpdatingKey(key);
    try {
      await updateProgress.mutateAsync({
        id: serviceOrderId,
        service,
        status: nextStatus,
        notes: notesByService[service]?.trim() || undefined,
      });
      const stepMeta = getProgressStepMeta(nextStatus, service);
      toast.success(
        `${service === 'siskopatuh' ? 'SISKOPATUH' : 'Visa'} diperbarui ke "${stepMeta.label}"`
      );
      setNotesByService((prev) => ({ ...prev, [service]: '' }));
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Gagal memperbarui status progress';
      toast.error(msg);
    } finally {
      setUpdatingKey(null);
    }
  };

  const history = meta?.progress?.history || [];

  return (
    <Card className="border border-[#e5e7eb] rounded-xl shadow-none bg-white overflow-hidden">
      <CardHeader className="py-4 px-5 border-b border-[#e5e7eb] bg-white flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="text-sm font-bold text-[#111111]">
            Status Progress Pengerjaan
          </CardTitle>
          <p className="text-xs text-zinc-500 mt-0.5">
            Klik tahap di bawah untuk memperbarui progress order secara langsung.
          </p>
        </div>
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
      </CardHeader>

      <CardContent className="p-5 space-y-6">
        {trackedServices.map((svc, svcIdx) => {
          const steps = getProgressStepsForService(svc.key);
          const currentStatus = getServiceOrderProgressStatus(meta, svc.key);
          const currentStepMeta = getProgressStepMeta(currentStatus, svc.key);
          const currentStepIndex = steps.findIndex((s) => s.value === currentStatus);
          const nextStep =
            currentStepIndex >= 0 && currentStepIndex < steps.length - 1
              ? steps[currentStepIndex + 1]
              : null;
          const entry = meta?.progress?.[svc.key];

          return (
            <div
              key={svc.key}
              className={svcIdx > 0 ? 'pt-6 border-t border-zinc-100 space-y-3.5' : 'space-y-3.5'}
            >
              {/* Service header + current badge + next step CTA */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                    {svc.label}
                  </span>
                  <Badge
                    variant="outline"
                    className={`text-[11px] font-semibold py-0.5 px-2.5 rounded-full shadow-none ${currentStepMeta.badgeClass}`}
                  >
                    {currentStepMeta.step}. {currentStepMeta.label}
                  </Badge>
                  {entry?.updatedAt && (
                    <span className="text-[11px] text-zinc-400">
                      Update: {formatProgressTimestamp(entry.updatedAt)}
                    </span>
                  )}
                </div>

                {nextStep && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={updateProgress.isPending}
                    onClick={() => handleSetStatus(svc.key, nextStep.value)}
                    className="h-8 px-3 bg-[#111111] hover:bg-[#242424] text-white text-xs font-semibold rounded-md shadow-none self-start sm:self-auto"
                  >
                    {updatingKey === `${svc.key}:${nextStep.value}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    <span>Lanjut: {nextStep.label}</span>
                  </Button>
                )}
              </div>

              {/* Visual progress stepper */}
              <div
                className={
                  steps.length <= 3
                    ? 'grid grid-cols-1 sm:grid-cols-3 gap-2'
                    : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2'
                }
              >
                {steps.map((step, idx) => {
                  const isCompleted = idx < currentStepIndex;
                  const isCurrent = idx === currentStepIndex;
                  const isUpdatingThis = updatingKey === `${svc.key}:${step.value}`;

                  return (
                    <button
                      key={step.value}
                      type="button"
                      disabled={updateProgress.isPending || isCurrent}
                      onClick={() => handleSetStatus(svc.key, step.value)}
                      className={`text-left p-2.5 rounded-lg border transition-all flex flex-col justify-between gap-1.5 ${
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
                        className={`text-[11px] font-semibold leading-tight ${
                          isCurrent ? 'text-white' : isCompleted ? 'text-emerald-900' : 'text-zinc-700'
                        }`}
                      >
                        {step.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Optional note input for the next status update */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <Input
                  value={notesByService[svc.key]}
                  onChange={(e) =>
                    setNotesByService((prev) => ({ ...prev, [svc.key]: e.target.value }))
                  }
                  placeholder={`Catatan opsional untuk update ${svc.key === 'siskopatuh' ? 'SISKOPATUH' : 'Visa'} (misal: no. approval hotel / kendala)...`}
                  className="h-8 text-xs border-[#e5e7eb] rounded-md bg-zinc-50/60 focus-visible:ring-0 focus-visible:border-[#111111]"
                />
                {entry?.notes && (
                  <span className="text-[11px] text-zinc-500 shrink-0">
                    Catatan terakhir: <span className="font-medium text-zinc-700">{entry.notes}</span>
                  </span>
                )}
              </div>
            </div>
          );
        })}

        {/* Collapsible progress history */}
        {showHistory && history.length > 0 && (
          <div className="pt-4 border-t border-zinc-200 space-y-2">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              Riwayat Perubahan Progress
            </h4>
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {history.map((item, idx) => {
                const stepMeta = getProgressStepMeta(item.status, item.service);
                return (
                  <div
                    key={`${item.updatedAt}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs bg-zinc-50 border border-zinc-100 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant="outline"
                        className="text-[10px] font-semibold py-0 px-1.5 bg-white text-zinc-700 border-zinc-200 shadow-none uppercase"
                      >
                        {item.service === 'siskopatuh' ? 'SISKOPATUH' : 'Visa'}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-semibold py-0 px-1.5 shadow-none ${stepMeta.badgeClass}`}
                      >
                        {stepMeta.step}. {stepMeta.label}
                      </Badge>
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
      </CardContent>
    </Card>
  );
}
