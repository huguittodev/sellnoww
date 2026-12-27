import { CheckCircle2, Clock, Download, Upload } from 'lucide-react';
import type { HistoryEntry } from '@shared/schemas';
import { Badge, Card } from '@/components/ui/primitives';
import { formatShortDate } from '@/lib/utils';

interface HistoryPageProps {
  entries: HistoryEntry[];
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

export function HistoryPage({ entries }: HistoryPageProps) {
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f3]">Historial</h1>
        <p className="mt-1 text-sm text-[#8a928a]">
          Registro local de preparaciones asistidas y copias de seguridad. No representa publicaciones automáticas en Wallapop.
        </p>
      </header>

      {entries.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <Clock className="h-8 w-8 text-[#4e554e]" />
          <h2 className="mt-3 text-base font-medium text-[#f3f5f3]">Sin actividad todavía</h2>
          <p className="mt-1 max-w-md text-sm text-[#737b73]">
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
    </div>
  );
}
