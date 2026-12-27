import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  Lock,
  Plus,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  formatMinorUnitsEur,
  type HistoryEntry,
  type Listing,
  type RepublicationRun,
} from '@shared/schemas';
import type { AppSettingsInfo, MarketplaceProviderStatus } from '@shared/types';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/primitives';
import { formatShortDate, getManagedPhotoUrl } from '@/lib/utils';

interface DashboardPageProps {
  listings: Listing[];
  history: HistoryEntry[];
  settings: AppSettingsInfo | null;
  providersStatus: MarketplaceProviderStatus[];
  republicationRuns: RepublicationRun[];
  simulating: boolean;
  reminderDue: boolean;
  onOpenWallapop: () => Promise<void>;
  onStartPrep: () => void;
  onRunSimulated: () => Promise<void>;
  onResolveManualReview: (runId: string) => Promise<void>;
  onNewListing: () => void;
  onGoListings: () => void;
  onGoHistory: () => void;
}

const RUN_STATE_LABEL: Record<RepublicationRun['state'], { label: string; variant: 'accent' | 'neutral' | 'warning' | 'success' }> = {
  pending: { label: 'Pendiente', variant: 'neutral' },
  validating: { label: 'Validando', variant: 'neutral' },
  snapshot_ready: { label: 'Instantánea lista', variant: 'neutral' },
  awaiting_authorization: { label: 'Sin autorización', variant: 'warning' },
  processing: { label: 'Procesando', variant: 'neutral' },
  verifying: { label: 'Verificando', variant: 'neutral' },
  completed: { label: 'Completada (simulada)', variant: 'success' },
  failed: { label: 'Fallida', variant: 'warning' },
  manual_review_required: { label: 'Revisión manual', variant: 'warning' },
};

export function DashboardPage({
  listings,
  history,
  settings,
  providersStatus,
  republicationRuns,
  simulating,
  reminderDue,
  onOpenWallapop,
  onStartPrep,
  onRunSimulated,
  onResolveManualReview,
  onNewListing,
  onGoListings,
  onGoHistory,
}: DashboardPageProps) {
  const selectedListings = listings.filter((l) => l.selected);
  const lastPrep = history.find((h) => h.type === 'assisted_preparation_completed') ?? null;
  const previewListings = (selectedListings.length > 0 ? selectedListings : listings).slice(0, 4);
  const pendingReminderCount = reminderDue ? selectedListings.length : 0;
  const wallapopStatus = providersStatus.find((p) => p.mode === 'real') ?? null;
  const pendingReviewRuns = republicationRuns.filter(
    (r) => r.state === 'manual_review_required' && !r.manualReviewResolvedAt,
  );
  const latestRun = republicationRuns[0] ?? null;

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

      {/* Republication engine status — clearly separating assisted, simulated, and blocked real execution */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#f3f5f3]">Motor de republicación</h2>
            <p className="mt-0.5 text-xs text-[#737b73]">
              Estado separado entre preparación manual, simulación local aislada y ejecución real.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={selectedListings.length === 0 || simulating}
            onClick={() => void onRunSimulated()}
          >
            <FlaskConical className="h-3.5 w-3.5 text-[#B9FA58]" />
            {simulating ? 'Simulando...' : 'Probar simulación local'}
          </Button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-[#222622] bg-[#121412] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#d9ded9]">Preparación asistida</span>
              <Badge variant="accent">Disponible</Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#737b73]">
              Flujo manual guiado con copias locales, fotos y apertura en tu navegador.
            </p>
          </div>

          <div className="rounded-lg border border-[#222622] bg-[#121412] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#d9ded9]">Simulación local</span>
              <Badge variant="neutral">Aislada</Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#737b73]">
              Valida instantáneas, SHA-256 y recuperación sin modificar Wallapop real.
            </p>
          </div>

          <div className="rounded-lg border border-[#222622] bg-[#121412] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#d9ded9]">
                <Lock className="h-3 w-3 text-amber-300" />
                Ejecución real Wallapop
              </span>
              <Badge variant="warning">Bloqueada</Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#737b73]">
              {wallapopStatus?.authorized
                ? 'Autorización API verificada.'
                : 'Sin API oficial autorizada para cuentas gratuitas de Wallapop.'}
            </p>
          </div>
        </div>

        {(pendingReviewRuns.length > 0 || latestRun) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#222622] bg-[#121412] px-3.5 py-2.5 text-xs">
            {pendingReviewRuns.length > 0 ? (
              <>
                <span className="text-amber-200">
                  {pendingReviewRuns.length} ejecución(es) requieren revisión manual: {pendingReviewRuns[0].listingTitle}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onResolveManualReview(pendingReviewRuns[0].id)}
                >
                  Marcar revisado
                </Button>
              </>
            ) : (
              latestRun && (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[#98a098]">
                    <Badge variant={RUN_STATE_LABEL[latestRun.state].variant}>
                      {latestRun.mode === 'simulated' && latestRun.state === 'completed'
                        ? 'Completada (simulada)'
                        : RUN_STATE_LABEL[latestRun.state].label}
                    </Badge>
                    <span>{latestRun.listingTitle}</span>
                    {latestRun.errorMessage && (
                      <span className="text-[#737b73]">· {latestRun.errorMessage}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={onGoHistory}
                    className="text-[11px] text-[#98a098] hover:text-[#B9FA58] cursor-pointer"
                  >
                    Ver detalle →
                  </button>
                </>
              )
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
