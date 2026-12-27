import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Plus,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  formatMinorUnitsEur,
  type HistoryEntry,
  type Listing,
} from '@shared/schemas';
import type { AppSettingsInfo } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';
import { formatShortDate, getManagedPhotoUrl } from '@/lib/utils';

interface DashboardPageProps {
  listings: Listing[];
  history: HistoryEntry[];
  settings: AppSettingsInfo | null;
  reminderDue: boolean;
  onOpenWallapop: () => Promise<void>;
  onStartPrep: () => void;
  onNewListing: () => void;
  onGoListings: () => void;
  onGoHistory: () => void;
}

export function DashboardPage({
  listings,
  history,
  settings,
  reminderDue,
  onOpenWallapop,
  onStartPrep,
  onNewListing,
  onGoListings,
  onGoHistory,
}: DashboardPageProps) {
  const selectedListings = listings.filter((l) => l.selected);
  const lastPrep = history.find((h) => h.type === 'assisted_preparation_completed') ?? null;
  const previewListings = (selectedListings.length > 0 ? selectedListings : listings).slice(0, 4);
  const pendingReminderCount = reminderDue ? selectedListings.length : 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f3]">Inicio</h1>
          <p className="mt-1 text-sm text-[#8a928a]">
            Resumen local y acceso rápido a la preparación asistida de tus anuncios.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <Button variant="secondary" onClick={onNewListing}>
            <Plus className="h-4 w-4" />
            Nuevo anuncio
          </Button>
          <Button
            variant="primary"
            disabled={selectedListings.length === 0}
            onClick={onStartPrep}
          >
            <ClipboardList className="h-4 w-4" />
            Preparar republicación asistida
          </Button>
        </div>
      </header>

      {reminderDue && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#B9FA58]/30 bg-[#B9FA58]/8 px-4 py-3 sm:flex-nowrap">
          <div className="flex min-w-0 items-start gap-3">
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-[#B9FA58]" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-[#f3f5f3]">
                Recordatorio de preparación ({settings?.reminderTime})
              </p>
              <p className="text-xs text-[#b4bcb4]">
                Tienes {selectedListings.length} anuncio(s) seleccionado(s). Este aviso solo aparece con Sellnoww abierto y no realiza acciones automáticas en Wallapop.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" className="shrink-0" onClick={onStartPrep}>
            Empezar ahora
          </Button>
        </div>
      )}

      {/* Metrics grid */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-[#7d857d]">
            <span className="text-xs font-medium">Guardados</span>
            <Layers className="h-4 w-4" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-[#f3f5f3] tabular-nums">
            {listings.length}
          </p>
          <p className="mt-0.5 text-[11px] text-[#697069]">Anuncios en este equipo</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-[#7d857d]">
            <span className="text-xs font-medium">Seleccionados</span>
            <CheckCircle2 className="h-4 w-4 text-[#B9FA58]" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-[#B9FA58] tabular-nums">
            {selectedListings.length}
          </p>
          <p className="mt-0.5 text-[11px] text-[#697069]">Listos para preparar</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-[#7d857d]">
            <span className="text-xs font-medium">Recordatorios hoy</span>
            <Bell className="h-4 w-4" />
          </div>
          <p className="mt-2.5 text-2xl font-semibold text-[#f3f5f3] tabular-nums">
            {pendingReminderCount}
          </p>
          <p className="mt-0.5 text-[11px] text-[#697069]">
            {settings?.remindersEnabled
              ? `Aviso diario: ${settings.reminderTime}`
              : 'Recordatorios desactivados'}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-[#7d857d]">
            <span className="text-xs font-medium">Última preparación</span>
            <Clock className="h-4 w-4" />
          </div>
          <p className="mt-2.5 text-sm font-semibold text-[#f3f5f3]">
            {lastPrep ? formatShortDate(lastPrep.createdAt) : 'Sin registros'}
          </p>
          <button
            type="button"
            onClick={onGoHistory}
            className="mt-1 text-[11px] text-[#98a098] hover:text-[#B9FA58] cursor-pointer"
          >
            Ver historial →
          </button>
        </Card>
      </section>

      {/* Main split */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Listing preview */}
        <Card className="flex flex-col p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#f3f5f3]">
                {selectedListings.length > 0 ? 'Anuncios seleccionados' : 'Vista previa de anuncios'}
              </h2>
              <p className="text-xs text-[#737b73]">
                Copia los datos y fotos guardadas para publicarlos manualmente.
              </p>
            </div>
            <Button variant="ghost" size="sm" onClick={onGoListings}>
              Ver todos
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          {previewListings.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[#2a2f2a] bg-[#121412] px-6 py-10 text-center">
              <Layers className="h-7 w-7 text-[#4e554e]" />
              <p className="mt-3 text-sm font-medium text-[#c2c9c2]">
                Todavía no hay anuncios guardados
              </p>
              <p className="mt-1 max-w-sm text-xs text-[#737b73]">
                Guarda tus anuncios y una copia local de sus fotografías para preparar su republicación de forma rápida y ordenada.
              </p>
              <Button variant="primary" size="sm" className="mt-4" onClick={onNewListing}>
                <Plus className="h-3.5 w-3.5" />
                Añadir primer anuncio
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-[#202420]">
              {previewListings.map((listing) => {
                const firstPhoto = [...listing.photos].sort((a, b) => a.order - b.order)[0];
                return (
                  <div key={listing.id} className="flex items-center gap-3.5 py-3 first:pt-0 last:pb-0">
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-[#252925] bg-[#121412]">
                      {firstPhoto ? (
                        <img
                          src={getManagedPhotoUrl(firstPhoto.relativePath)}
                          alt={listing.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#4e554e]">
                          <ImageIcon className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[#f3f5f3]">{listing.title}</p>
                      <p className="mt-0.5 text-xs text-[#737b73]">
                        {listing.category} · {CONDITION_LABELS[listing.condition]} · {listing.photos.length} foto(s)
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-[#f3f5f3] tabular-nums">
                        {formatMinorUnitsEur(listing.priceMinor)}
                      </p>
                      {listing.selected && (
                        <span className="text-[10px] font-medium text-[#B9FA58]">Seleccionado</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Marketplace access card */}
        <Card className="flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#f3f5f3]">Wallapop</h2>
              <Badge variant="neutral">Sin conexión API</Badge>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[#98a098]">
              Sellnoww no solicita tu contraseña, cookies ni tokens de sesión. Inicia sesión directamente en el sitio oficial desde tu navegador habitual.
            </p>

            <div className="mt-4 space-y-2 rounded-lg border border-[#222622] bg-[#121412] p-3 text-xs text-[#8a928a]">
              <p className="font-medium text-[#c2c9c2]">Flujo actual</p>
              <p>1. Selecciona los anuncios guardados.</p>
              <p>2. Usa «Preparar republicación asistida».</p>
              <p>3. Copia textos, abre fotos y publica manualmente en Wallapop.</p>
            </div>
          </div>

          <div className="mt-5 space-y-2">
            <Button
              variant="secondary"
              className="w-full justify-center"
              onClick={() => void onOpenWallapop()}
            >
              <ExternalLink className="h-4 w-4" />
              Abrir Wallapop
            </Button>
            <p className="text-center text-[11px] text-[#697069]">
              Abre https://es.wallapop.com/ en tu navegador
            </p>
          </div>
        </Card>
      </section>
    </div>
  );
}
