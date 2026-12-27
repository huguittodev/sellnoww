import { AlertTriangle, CheckCircle2, Clock, Download, FlaskConical, Lock, Upload } from 'lucide-react';
import type { HistoryEntry, RepublicationRun } from '@shared/schemas';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';
import { formatShortDate } from '@/lib/utils';

interface HistoryPageProps {
  entries: HistoryEntry[];
  republicationRuns: RepublicationRun[];
  onResolveManualReview: (runId: string) => Promise<void>;
}

const EVENT_META: Record<
  HistoryEntry['type'],
  { label: string; variant: 'accent' | 'neutral' | 'success'; icon: typeof CheckCircle2 }
> = {
  assisted_preparation_completed: {
    label: 'Preparación asistida',
    variant: 'accent',
    icon: CheckCircle2,
  },
  backup_exported: {
    label: 'Copia exportada',
    variant: 'neutral',
    icon: Download,
  },
  backup_imported: {
    label: 'Copia restaurada',
    variant: 'success',
    icon: Upload,
  },
};

export function HistoryPage({
  entries,
  republicationRuns,
  onResolveManualReview,
}: HistoryPageProps) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f3]">Historial</h1>
        <p className="mt-1 text-sm text-[#8a928a]">
          Los registros de preparación asistida del cliente se mantienen separados de las ejecuciones simuladas del motor.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[#d9ded9]">
          Actividad real local (preparación asistida y copias)
        </h2>
        {entries.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <Clock className="h-7 w-7 text-[#4e554e]" />
            <h3 className="mt-3 text-sm font-medium text-[#f3f5f3]">Sin actividad todavía</h3>
            <p className="mt-1 max-w-md text-xs text-[#737b73]">
              Cuando completes la preparación asistida de un anuncio o exportes una copia local, aparecerá aquí.
            </p>
          </Card>
        ) : (
          <Card className="divide-y divide-[#202420]">
            {entries.map((entry) => {
              const meta = EVENT_META[entry.type];
              const Icon = meta.icon;
              return (
                <div key={entry.id} className="flex items-start gap-3.5 px-5 py-4">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#252925] bg-[#121412] text-[#b4bcb4]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                      <span className="text-xs text-[#697069] tabular-nums">
                        {formatShortDate(entry.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-[#d9ded9]">{entry.summary}</p>
                  </div>
                </div>
              );
            })}
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-[#d9ded9]">
            Ejecuciones del motor de republicación
          </h2>
          <Badge variant="neutral">Separado del historial real</Badge>
        </div>

        {republicationRuns.length === 0 ? (
          <Card className="px-5 py-8 text-center text-xs text-[#737b73]">
            No se ha ejecutado ninguna simulación local ni intento de republicación todavía.
          </Card>
        ) : (
          <Card className="divide-y divide-[#202420]">
            {republicationRuns.map((run) => {
              const needsReview =
                run.state === 'manual_review_required' && !run.manualReviewResolvedAt;
              return (
                <div key={run.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#252925] bg-[#121412] text-[#b4bcb4]">
                      {run.state === 'awaiting_authorization' ? (
                        <Lock className="h-4 w-4 text-amber-300" />
                      ) : needsReview ? (
                        <AlertTriangle className="h-4 w-4 text-amber-300" />
                      ) : (
                        <FlaskConical className="h-4 w-4 text-[#B9FA58]" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={run.isSimulated ? 'neutral' : 'warning'}>
                          {run.isSimulated ? 'Simulación local' : 'Wallapop real (bloqueado)'}
                        </Badge>
                        <Badge
                          variant={
                            run.state === 'completed'
                              ? 'success'
                              : run.state === 'failed' ||
                                  run.state === 'awaiting_authorization' ||
                                  needsReview
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {run.state === 'completed' && run.isSimulated
                            ? 'Completada (simulada)'
                            : run.state === 'manual_review_required'
                              ? run.manualReviewResolvedAt
                                ? 'Revisión manual resuelta'
                                : 'Revisión manual requerida'
                              : run.state === 'awaiting_authorization'
                                ? 'Sin autorización'
                                : run.state === 'failed'
                                  ? 'Fallida'
                                  : run.state}
                        </Badge>
                        <span className="text-xs text-[#697069] tabular-nums">
                          {formatShortDate(run.startedAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm font-medium text-[#d9ded9]">
                        {run.listingTitle}
                      </p>
                      <p className="mt-0.5 text-xs text-[#8a928a]">
                        {run.errorMessage ??
                          run.stateHistory[run.stateHistory.length - 1]?.detail ??
                          'Ejecución registrada.'}
                      </p>
                    </div>
                  </div>
                  {needsReview && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void onResolveManualReview(run.id)}
                    >
                      Marcar revisado
                    </Button>
                  )}
                </div>
              );
            })}
          </Card>
        )}
      </section>
    </div>
  );
}
