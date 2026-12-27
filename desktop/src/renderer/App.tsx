import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  FolderOpen,
  ListChecks,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { CONDITION_LABELS, formatMinorUnitsEur } from '@shared/schemas';
import type { Listing, RuntimeHealthStatus, WorkflowSnapshot } from '@shared/types';
import { ListingPrepSheet } from '@/components/ListingPrepSheet';
import { Button } from '@/components/ui/button';

const FALLBACK_VERSION = '0.1.2';
const WALLAPOP_UPLOAD_URL = 'https://es.wallapop.com/app/catalog/upload';
const WALLAPOP_PUBLISHED_URL = 'https://es.wallapop.com/app/catalog/published';

function mediaUrl(relativePath: string): string {
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `sellnoww-media://photo/${clean}`;
}

function isBridgeAvailable(): boolean {
  const api = window.sellnoww as Partial<typeof window.sellnoww> | undefined;
  return Boolean(
    api &&
      typeof api.system?.health === 'function' &&
      typeof api.workflow?.getState === 'function' &&
      typeof api.workflow?.connect === 'function' &&
      typeof api.workflow?.confirmBrowserReady === 'function' &&
      typeof api.workflow?.disconnect === 'function' &&
      typeof api.workflow?.startBatch === 'function' &&
      typeof api.workflow?.advanceAssistedStep === 'function' &&
      typeof api.workflow?.resolveAssistedItem === 'function' &&
      typeof api.workflow?.resumeAssistedBatch === 'function' &&
      typeof api.workflow?.discardInterruptedBatch === 'function' &&
      typeof api.workflow?.cancelBatch === 'function' &&
      typeof api.workflow?.reset === 'function' &&
      typeof api.workflow?.onStateChanged === 'function' &&
      typeof api.listings?.list === 'function' &&
      typeof api.clipboard?.writeText === 'function' &&
      typeof api.shell?.openWallapop === 'function',
  );
}

function getStatusDotClass(snapshot: WorkflowSnapshot): string {
  switch (snapshot.state) {
    case 'connected':
    case 'ready':
      return 'bg-[#B9FA58] shadow-[0_0_8px_rgba(185,250,88,0.5)]';
    case 'connection_pending':
    case 'browser_opened':
      return 'bg-amber-300 animate-pulse';
    case 'integration_unavailable':
      return 'bg-amber-400';
    default:
      return 'bg-[#697069]';
  }
}

function getStatusCardBorder(snapshot: WorkflowSnapshot): string {
  switch (snapshot.state) {
    case 'connected':
    case 'ready':
      return 'border-[#B9FA58]/30 bg-[#161a15]';
    case 'browser_opened':
    case 'integration_unavailable':
      return 'border-amber-500/25 bg-[#1b1913]';
    default:
      return 'border-[#252925] bg-[#161816]';
  }
}

const ISSUE_LABELS: Record<string, string> = {
  failed: 'Fallido',
  skipped: 'Omitido',
  manual_review_required: 'Revisión manual',
  cancelled: 'Cancelado',
};

export function App() {
  const [bootError, setBootError] = useState<string | null>(null);
  const [health, setHealth] = useState<RuntimeHealthStatus | null>(null);
  const [snapshot, setSnapshot] = useState<WorkflowSnapshot | null>(null);
  const [listings, setListings] = useState<Listing[]>([]);
  const [prepOpen, setPrepOpen] = useState(false);
  const [copiedField, setCopiedField] = useState<'title' | 'description' | 'price' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const refreshListings = async () => {
    const [items, stateRes] = await Promise.all([
      window.sellnoww.listings.list(),
      window.sellnoww.workflow.getState(),
    ]);
    setListings(items);
    setSnapshot(stateRes);
  };

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    async function boot() {
      if (!isBridgeAvailable()) {
        if (active) {
          setBootError(
            'El puente de comunicación con el proceso principal no está disponible. Reinstala o reinicia la aplicación.',
          );
        }
        return;
      }

      try {
        unsubscribe = window.sellnoww.workflow.onStateChanged((next) => {
          if (active) {
            setSnapshot(next);
          }
        });

        const [healthRes, stateRes, items] = await Promise.all([
          window.sellnoww.system.health(),
          window.sellnoww.workflow.getState(),
          window.sellnoww.listings.list(),
        ]);

        if (!healthRes.ok || !healthRes.storageReady) {
          if (active) {
            setBootError('El almacenamiento local no está listo para iniciar Sellnoww.');
          }
          return;
        }

        if (active) {
          setHealth(healthRes);
          setSnapshot(stateRes);
          setListings(items);
        }
      } catch (err) {
        if (active) {
          setBootError(
            err instanceof Error
              ? err.message
              : 'No se pudo inicializar el estado interno de Sellnoww.',
          );
        }
      }
    }

    void boot();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const appVersion = health?.appVersion ?? FALLBACK_VERSION;

  const runAction = async (tag: string, fn: () => Promise<WorkflowSnapshot>) => {
    setActionError(null);
    setBusyAction(tag);
    try {
      const next = await fn();
      setSnapshot(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo completar la operación.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopy = async (field: 'title' | 'description' | 'price', text: string) => {
    try {
      await window.sellnoww.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((cur) => (cur === field ? null : cur));
      }, 1500);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo copiar al portapapeles.');
    }
  };

  if (bootError) {
    return (
      <div className="flex h-screen flex-col bg-[#101110] text-[#f3f5f3]">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#252925] px-6">
          <div className="text-[19px] font-bold tracking-tight">
            sellnoww<span className="text-[#B9FA58]">.</span>
          </div>
          <span className="rounded-full border border-[#252925] bg-[#161816] px-2.5 py-0.5 text-[11px] font-medium text-[#98a098] tabular-nums">
            v{appVersion}
          </span>
        </header>
        <main className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#522727] bg-[#1a1313] p-6 text-center">
            <ShieldAlert className="mx-auto mb-3 h-9 w-9 text-[#fca5a5]" />
            <h1 className="text-lg font-semibold text-[#f3f5f3]">Error de inicio</h1>
            <p className="mt-2 text-sm leading-relaxed text-[#d4a5a5]">{bootError}</p>
          </div>
        </main>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex h-screen flex-col bg-[#101110] text-[#f3f5f3]">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#252925] px-6">
          <div className="text-[19px] font-bold tracking-tight">
            sellnoww<span className="text-[#B9FA58]">.</span>
          </div>
          <span className="rounded-full border border-[#252925] bg-[#161816] px-2.5 py-0.5 text-[11px] font-medium text-[#98a098] tabular-nums">
            v{appVersion}
          </span>
        </header>
        <main className="flex flex-1 items-center justify-center p-6">
          <Loader2 className="h-6 w-6 animate-spin text-[#B9FA58]" aria-label="Cargando" />
        </main>
      </div>
    );
  }

  const isControlledExecuting = snapshot.state === 'executing' || snapshot.state === 'cancelling';
  const isAssistedExecuting = snapshot.state === 'assisted_executing' && Boolean(snapshot.assistedBatch);
  const isResultState =
    snapshot.state === 'completed' ||
    snapshot.state === 'completed_with_errors' ||
    snapshot.state === 'cancelled' ||
    snapshot.state === 'manual_review_required';
  const isConnected = snapshot.connection.connected;
  const isBrowserOpened = snapshot.state === 'browser_opened';
  const isConnecting =
    snapshot.state === 'connection_pending' || (busyAction === 'connect' && !isConnected && !isBrowserOpened);
  const visibleError = actionError ?? snapshot.errorMessage;
  const activeItem = snapshot.assistedBatch?.currentItem ?? null;

  return (
    <div className="flex h-screen min-h-0 flex-col bg-[#101110] text-[#f3f5f3]">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#252925] px-6">
        <div className="text-[19px] font-bold tracking-tight select-none">
          sellnoww<span className="text-[#B9FA58]">.</span>
        </div>
        <span
          data-testid="app-version"
          className="rounded-full border border-[#252925] bg-[#161816] px-2.5 py-0.5 text-[11px] font-medium text-[#98a098] tabular-nums"
        >
          v{appVersion}
        </span>
      </header>

      <main className="flex flex-1 items-start justify-center overflow-y-auto px-6 py-6 sm:items-center">
        <div className="w-full max-w-[440px]">
          {prepOpen && !isControlledExecuting && !isAssistedExecuting ? (
            <ListingPrepSheet
              listings={listings}
              onRefresh={refreshListings}
              onClose={() => {
                setPrepOpen(false);
                void refreshListings();
              }}
            />
          ) : !isControlledExecuting && !isAssistedExecuting && !isResultState ? (
            <div className="space-y-5">
              <div className="space-y-2 text-center">
                <h1 className="text-[28px] leading-tight font-bold tracking-tight text-[#f3f5f3]">
                  Republica tus anuncios
                </h1>
                <p className="text-[15px] text-[#98a098]">
                  {snapshot.isControlledTestMode
                    ? 'Todos tus anuncios en un solo clic.'
                    : 'Republicación asistida paso a paso desde tu navegador.'}
                </p>
              </div>

              {snapshot.interruptedRecoveryCount > 0 && snapshot.recoveryNoticeText && (
                <div
                  data-testid="recovery-notice"
                  className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-3 text-xs leading-relaxed text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <span>{snapshot.recoveryNoticeText}</span>
                </div>
              )}

              {snapshot.interruptedAssistedBatch && (
                <div
                  data-testid="interrupted-assisted-banner"
                  className="space-y-2.5 rounded-xl border border-[#B9FA58]/30 bg-[#161a15] p-3.5 text-xs"
                >
                  <div className="font-semibold text-[#B9FA58]">
                    Tienes un proceso asistido pendiente ({snapshot.interruptedAssistedBatch.completedCount}/
                    {snapshot.interruptedAssistedBatch.totalCount} completados)
                  </div>
                  <div className="flex gap-2">
                    <Button
                      data-testid="resume-assisted-btn"
                      variant="primary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('resume', () => window.sellnoww.workflow.resumeAssistedBatch())
                      }
                    >
                      Reanudar
                    </Button>
                    <Button
                      data-testid="discard-assisted-btn"
                      variant="secondary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('discard', () =>
                          window.sellnoww.workflow.discardInterruptedBatch(),
                        )
                      }
                    >
                      Descartar
                    </Button>
                  </div>
                </div>
              )}

              <section
                data-testid="connection-status-card"
                data-workflow-state={snapshot.state}
                className={`rounded-2xl border p-4 transition-colors ${getStatusCardBorder(snapshot)}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${getStatusDotClass(snapshot)}`} />
                    <span className="text-xs font-medium tracking-wide text-[#98a098] uppercase">
                      Wallapop
                    </span>
                  </div>
                  <span
                    data-testid="connection-status-label"
                    className={`text-xs font-semibold ${
                      isConnected
                        ? 'text-[#B9FA58]'
                        : isBrowserOpened || snapshot.state === 'integration_unavailable'
                          ? 'text-amber-300'
                          : 'text-[#d4dad4]'
                    }`}
                  >
                    {snapshot.connection.statusLabel}
                  </span>
                </div>
                <p
                  data-testid="connection-status-detail"
                  className="mt-2.5 text-sm leading-relaxed text-[#b4bcb4]"
                >
                  {snapshot.connection.detail}
                </p>

                {!snapshot.isControlledTestMode && (
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#252925] pt-3">
                    <span
                      data-testid="prepared-counts"
                      className="text-xs text-[#98a098] tabular-nums"
                    >
                      Preparados: {snapshot.selectedListingsCount} de {snapshot.preparedListingsCount} seleccionados
                    </span>
                    <button
                      data-testid="open-prep-btn"
                      type="button"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B9FA58] hover:underline cursor-pointer"
                      onClick={() => {
                        setPrepOpen(true);
                        void refreshListings();
                      }}
                    >
                      <ListChecks className="h-3.5 w-3.5" />
                      Preparar anuncios
                    </button>
                  </div>
                )}
              </section>

              {visibleError && (
                <div
                  role="alert"
                  data-testid="workflow-error"
                  className="flex items-start gap-2.5 rounded-xl border border-[#522727] bg-[#221515] px-3.5 py-3 text-xs leading-relaxed text-[#fca5a5]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#fca5a5]" />
                  <span>{visibleError}</span>
                </div>
              )}

              <div className="flex flex-col gap-3">
                {!snapshot.isControlledTestMode && isBrowserOpened ? (
                  <div className="space-y-2">
                    <Button
                      data-testid="confirm-browser-ready-btn"
                      variant="outline"
                      size="lg"
                      className="h-11 w-full justify-center border-[#B9FA58]/50 text-sm font-medium text-[#B9FA58] hover:bg-[#B9FA58]/10"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('confirm', () =>
                          window.sellnoww.workflow.confirmBrowserReady(),
                        )
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Ya he iniciado sesión
                    </Button>
                    <button
                      type="button"
                      className="w-full text-center text-xs text-[#98a098] hover:text-[#f3f5f3] cursor-pointer"
                      onClick={() => void window.sellnoww.shell.openWallapop()}
                    >
                      Volver a abrir Wallapop en el navegador
                    </button>
                  </div>
                ) : !snapshot.isControlledTestMode && isConnected ? (
                  <Button
                    data-testid="disconnect-btn"
                    variant="secondary"
                    size="lg"
                    className="h-11 w-full justify-center text-sm font-medium"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction('disconnect', () => window.sellnoww.workflow.disconnect())
                    }
                  >
                    <LogOut className="h-4 w-4" />
                    Cambiar cuenta / Cerrar sesión
                  </Button>
                ) : (
                  <Button
                    data-testid="connect-btn"
                    variant={isConnected ? 'secondary' : 'outline'}
                    size="lg"
                    className="h-11 w-full justify-center text-sm font-medium"
                    disabled={!snapshot.canConnect || isConnecting || busyAction === 'start'}
                    onClick={() =>
                      void runAction('connect', () => window.sellnoww.workflow.connect())
                    }
                  >
                    {isConnecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <LogIn className="h-4 w-4" />
                    )}
                    {isConnecting ? 'Conectando...' : 'Iniciar sesión en Wallapop'}
                  </Button>
                )}

                <Button
                  data-testid="republish-btn"
                  variant="primary"
                  size="lg"
                  className="h-12 w-full justify-center text-[15px] font-semibold"
                  disabled={!snapshot.canExecute || isConnecting || busyAction === 'start'}
                  onClick={() =>
                    void runAction('start', () => window.sellnoww.workflow.startBatch())
                  }
                >
                  <RefreshCw className="h-4 w-4" />
                  {snapshot.isControlledTestMode
                    ? 'Republicar todos los anuncios'
                    : 'Iniciar republicación asistida'}
                </Button>
              </div>
            </div>
          ) : isAssistedExecuting && snapshot.assistedBatch && activeItem ? (
            <div data-testid="assisted-execution-view" className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs text-[#98a098] tabular-nums">
                  <span>
                    Anuncio {snapshot.assistedBatch.currentPosition} de{' '}
                    {snapshot.assistedBatch.totalListings}
                  </span>
                  <span className="font-semibold text-[#B9FA58]">
                    {snapshot.assistedBatch.percentage}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={snapshot.assistedBatch.percentage}
                  className="h-2 w-full overflow-hidden rounded-full bg-[#252925]"
                >
                  <div
                    className="h-full rounded-full bg-[#B9FA58] transition-all duration-300"
                    style={{ width: `${snapshot.assistedBatch.percentage}%` }}
                  />
                </div>
              </div>

              <section className="space-y-3.5 rounded-2xl border border-[#252925] bg-[#161816] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium tracking-wide text-[#B9FA58] uppercase">
                      {activeItem.step === 'publish'
                        ? 'Paso 1 de 2 · Publicar anuncio'
                        : 'Paso 2 de 2 · Retirar anuncio original'}
                    </div>
                    <h2
                      data-testid="assisted-item-title"
                      className="mt-0.5 truncate text-base font-bold text-[#f3f5f3]"
                    >
                      {activeItem.snapshot.title}
                    </h2>
                    <div className="text-xs text-[#98a098]">
                      {formatMinorUnitsEur(activeItem.snapshot.priceMinor)} ·{' '}
                      {activeItem.snapshot.category} ·{' '}
                      {CONDITION_LABELS[activeItem.snapshot.condition]}
                    </div>
                  </div>
                </div>

                {activeItem.snapshot.photos.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {activeItem.snapshot.photos.map((photo) => (
                      <img
                        key={photo.id}
                        src={mediaUrl(photo.relativePath)}
                        alt={photo.originalName}
                        className="h-14 w-14 shrink-0 rounded-lg border border-[#252925] object-cover"
                      />
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    data-testid="copy-title-btn"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleCopy('title', activeItem.snapshot.title)}
                  >
                    {copiedField === 'title' ? (
                      <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5" />
                    )}
                    {copiedField === 'title' ? 'Copiado' : 'Copiar título'}
                  </Button>
                  <Button
                    data-testid="copy-price-btn"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void handleCopy(
                        'price',
                        (activeItem.snapshot.priceMinor / 100).toFixed(2).replace('.', ','),
                      )
                    }
                  >
                    {copiedField === 'price' ? (
                      <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5" />
                    )}
                    {copiedField === 'price' ? 'Copiado' : 'Copiar precio'}
                  </Button>
                  <Button
                    data-testid="copy-description-btn"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void handleCopy('description', activeItem.snapshot.description)
                    }
                  >
                    {copiedField === 'description' ? (
                      <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                    ) : (
                      <ClipboardCopy className="h-3.5 w-3.5" />
                    )}
                    {copiedField === 'description' ? 'Copiado' : 'Copiar descripción'}
                  </Button>
                  <Button
                    data-testid="open-photos-btn"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      void window.sellnoww.listings.openPhotoFolder(activeItem.listingId)
                    }
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Abrir fotos
                  </Button>
                </div>

                {activeItem.step === 'publish' ? (
                  <div className="space-y-2 border-t border-[#252925] pt-3">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full justify-center"
                      onClick={() => void window.sellnoww.shell.openWallapop(WALLAPOP_UPLOAD_URL)}
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Abrir Wallapop para publicar
                    </Button>
                    <Button
                      data-testid="assisted-published-btn"
                      variant="primary"
                      size="default"
                      className="w-full justify-center"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('advance', () =>
                          window.sellnoww.workflow.advanceAssistedStep(activeItem.itemId),
                        )
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Ya lo he publicado
                    </Button>
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <Button
                        data-testid="assisted-skip-btn"
                        variant="ghost"
                        size="sm"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction('skip', () =>
                            window.sellnoww.workflow.resolveAssistedItem({
                              itemId: activeItem.itemId,
                              outcome: 'skipped',
                            }),
                          )
                        }
                      >
                        <SkipForward className="h-3 w-3" />
                        Omitir
                      </Button>
                      <Button
                        data-testid="assisted-fail-btn"
                        variant="ghost"
                        size="sm"
                        className="text-[#fca5a5]"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction('fail', () =>
                            window.sellnoww.workflow.resolveAssistedItem({
                              itemId: activeItem.itemId,
                              outcome: 'failed',
                            }),
                          )
                        }
                      >
                        Fallido
                      </Button>
                      <Button
                        data-testid="assisted-review-btn"
                        variant="ghost"
                        size="sm"
                        className="text-amber-300"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction('review', () =>
                            window.sellnoww.workflow.resolveAssistedItem({
                              itemId: activeItem.itemId,
                              outcome: 'manual_review_required',
                            }),
                          )
                        }
                      >
                        Revisión
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 border-t border-[#252925] pt-3">
                    <p className="text-xs leading-relaxed text-[#98a098]">
                      Verifica tu nuevo anuncio en Wallapop y retira el original manualmente si procede.
                      Sellnoww nunca elimina anuncios de forma automática.
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full justify-center"
                      onClick={() =>
                        void window.sellnoww.shell.openWallapop(
                          activeItem.snapshot.originalUrl || WALLAPOP_PUBLISHED_URL,
                        )
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Abrir anuncio original en Wallapop
                    </Button>
                    <Button
                      data-testid="assisted-complete-btn"
                      variant="primary"
                      size="default"
                      className="w-full justify-center"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('complete', () =>
                          window.sellnoww.workflow.resolveAssistedItem({
                            itemId: activeItem.itemId,
                            outcome: 'completed',
                          }),
                        )
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Confirmar completado
                    </Button>
                    <Button
                      data-testid="assisted-review-step2-btn"
                      variant="secondary"
                      size="sm"
                      className="w-full justify-center text-amber-300"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction('review2', () =>
                          window.sellnoww.workflow.resolveAssistedItem({
                            itemId: activeItem.itemId,
                            outcome: 'manual_review_required',
                            reason: 'Publicado por el usuario; retirada del original pendiente de revisión.',
                          }),
                        )
                      }
                    >
                      Dejar en revisión manual
                    </Button>
                  </div>
                )}
              </section>

              {visibleError && (
                <div role="alert" className="rounded-xl border border-[#522727] bg-[#221515] px-3 py-2 text-xs text-[#fca5a5]">
                  {visibleError}
                </div>
              )}

              <Button
                data-testid="cancel-btn"
                variant="danger"
                size="default"
                className="w-full justify-center"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction('cancel', () => window.sellnoww.workflow.cancelBatch())
                }
              >
                <Ban className="h-4 w-4" />
                Cancelar
              </Button>
            </div>
          ) : isControlledExecuting && snapshot.progress ? (
            <div data-testid="execution-view" className="space-y-6">
              <div className="space-y-2 text-center">
                <h1 className="text-2xl font-bold tracking-tight text-[#f3f5f3]">
                  {snapshot.state === 'cancelling'
                    ? 'Cancelando ejecución...'
                    : 'Republicando anuncios'}
                </h1>
                <p className="text-sm text-[#98a098]">
                  Mantén esta ventana abierta hasta que finalice el proceso.
                </p>
              </div>

              <section className="space-y-4 rounded-2xl border border-[#252925] bg-[#161816] p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <span
                    data-testid="progress-counter"
                    className="text-sm font-semibold text-[#f3f5f3] tabular-nums"
                  >
                    {snapshot.progress.completedListings} de {snapshot.progress.totalListings} completados
                  </span>
                  <span className="text-xs font-semibold text-[#B9FA58] tabular-nums">
                    {snapshot.progress.percentage}%
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={snapshot.progress.percentage}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-[#252925]"
                >
                  <div
                    className="h-full rounded-full bg-[#B9FA58] transition-all duration-300"
                    style={{ width: `${snapshot.progress.percentage}%` }}
                  />
                </div>

                <div className="space-y-1.5 rounded-xl border border-[#252925] bg-[#121412] p-3.5">
                  <div className="text-[11px] font-medium tracking-wide text-[#697069] uppercase">
                    Anuncio actual
                  </div>
                  <div
                    data-testid="current-listing-title"
                    className="truncate text-sm font-medium text-[#f3f5f3]"
                  >
                    {snapshot.progress.currentListingTitle ?? 'Preparando lista de anuncios...'}
                  </div>
                  <div
                    data-testid="current-operation"
                    className="text-xs leading-relaxed text-[#98a098]"
                  >
                    {snapshot.progress.currentOperation}
                  </div>
                </div>
              </section>

              <Button
                data-testid="cancel-btn"
                variant="danger"
                size="lg"
                className="h-11 w-full justify-center"
                disabled={!snapshot.canCancel || snapshot.state === 'cancelling' || busyAction === 'cancel'}
                onClick={() =>
                  void runAction('cancel', () => window.sellnoww.workflow.cancelBatch())
                }
              >
                {snapshot.state === 'cancelling' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Ban className="h-4 w-4" />
                )}
                {snapshot.state === 'cancelling' ? 'Cancelando...' : 'Cancelar'}
              </Button>
            </div>
          ) : isResultState && snapshot.result ? (
            <div data-testid="result-view" data-outcome={snapshot.result.outcome} className="space-y-5">
              <div className="space-y-2 text-center">
                {snapshot.result.outcome === 'completed' && (
                  <CheckCircle2 className="mx-auto h-11 w-11 text-[#B9FA58]" />
                )}
                {snapshot.result.outcome === 'manual_review_required' && (
                  <AlertTriangle className="mx-auto h-11 w-11 text-amber-300" />
                )}
                {snapshot.result.outcome === 'completed_with_errors' && (
                  <XCircle className="mx-auto h-11 w-11 text-[#fca5a5]" />
                )}
                {snapshot.result.outcome === 'cancelled' && (
                  <Ban className="mx-auto h-11 w-11 text-[#98a098]" />
                )}

                <h1 data-testid="result-title" className="text-2xl font-bold tracking-tight text-[#f3f5f3]">
                  {snapshot.result.title}
                </h1>
                <p data-testid="result-summary" className="text-sm leading-relaxed text-[#98a098]">
                  {snapshot.result.summary}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-3.5">
                  <div className="text-xs text-[#98a098]">Completados</div>
                  <div
                    data-testid="metric-completed"
                    className="mt-1 text-2xl font-bold text-[#B9FA58] tabular-nums"
                  >
                    {snapshot.result.completedListings}
                  </div>
                </div>
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-3.5">
                  <div className="text-xs text-[#98a098]">Fallidos</div>
                  <div
                    data-testid="metric-failed"
                    className={`mt-1 text-2xl font-bold tabular-nums ${
                      snapshot.result.failedListings > 0 ? 'text-[#fca5a5]' : 'text-[#f3f5f3]'
                    }`}
                  >
                    {snapshot.result.failedListings}
                  </div>
                </div>
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-3.5">
                  <div className="text-xs text-[#98a098]">Revisión manual</div>
                  <div
                    data-testid="metric-manual-review"
                    className={`mt-1 text-2xl font-bold tabular-nums ${
                      snapshot.result.manualReviewRequired > 0
                        ? 'text-amber-300'
                        : 'text-[#f3f5f3]'
                    }`}
                  >
                    {snapshot.result.manualReviewRequired}
                  </div>
                </div>
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-3.5">
                  <div className="text-xs text-[#98a098]">Omitidos / sin proc.</div>
                  <div
                    data-testid="metric-unprocessed"
                    className="mt-1 text-2xl font-bold text-[#d4dad4] tabular-nums"
                  >
                    {snapshot.result.cancelledOrUnprocessed}
                  </div>
                </div>
              </div>

              {snapshot.result.issues.length > 0 && (
                <section
                  data-testid="result-issues-list"
                  className="space-y-2 rounded-2xl border border-[#252925] bg-[#161816] p-3.5"
                >
                  <div className="text-xs font-semibold text-[#d4dad4]">Detalle de incidencias</div>
                  <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
                    {snapshot.result.issues.map((issue, idx) => (
                      <div
                        key={`${issue.listingId}-${idx}`}
                        className="rounded-lg border border-[#252925] bg-[#121412] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-[#f3f5f3]">
                            {issue.listingTitle}
                          </span>
                          <span className="shrink-0 text-[11px] text-amber-300">
                            {ISSUE_LABELS[issue.status] ?? issue.status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-[#98a098]">
                          {issue.reason}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <Button
                data-testid="reset-btn"
                variant="secondary"
                size="lg"
                className="h-11 w-full justify-center"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction('reset', async () => window.sellnoww.workflow.reset())
                }
              >
                <RotateCcw className="h-4 w-4" />
                Volver al inicio
              </Button>
            </div>
          ) : null}
        </div>
      </main>
    </div>
  );
}
