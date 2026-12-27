import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Loader2,
  LogIn,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { RuntimeHealthStatus, WorkflowSnapshot } from '@shared/types';
import { Button } from '@/components/ui/button';

const FALLBACK_VERSION = '0.1.1';

function isBridgeAvailable(): boolean {
  const api = window.sellnoww as Partial<typeof window.sellnoww> | undefined;
  return Boolean(
    api &&
      typeof api.system?.health === 'function' &&
      typeof api.workflow?.getState === 'function' &&
      typeof api.workflow?.connect === 'function' &&
      typeof api.workflow?.startBatch === 'function' &&
      typeof api.workflow?.cancelBatch === 'function' &&
      typeof api.workflow?.reset === 'function' &&
      typeof api.workflow?.onStateChanged === 'function',
  );
}

function getStatusDotClass(snapshot: WorkflowSnapshot): string {
  switch (snapshot.state) {
    case 'connected':
    case 'ready':
      return 'bg-[#B9FA58] shadow-[0_0_8px_rgba(185,250,88,0.5)]';
    case 'connection_pending':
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
    case 'integration_unavailable':
      return 'border-amber-500/25 bg-[#1b1913]';
    default:
      return 'border-[#252925] bg-[#161816]';
  }
}

export function App() {
  const [bootError, setBootError] = useState<string | null>(null);
  const [health, setHealth] = useState<RuntimeHealthStatus | null>(null);
  const [snapshot, setSnapshot] = useState<WorkflowSnapshot | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'connect' | 'start' | 'cancel' | 'reset' | null>(
    null,
  );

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

        const [healthRes, stateRes] = await Promise.all([
          window.sellnoww.system.health(),
          window.sellnoww.workflow.getState(),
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

  const handleConnect = async () => {
    setActionError(null);
    setBusyAction('connect');
    try {
      const next = await window.sellnoww.workflow.connect();
      setSnapshot(next);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión en Wallapop.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartBatch = async () => {
    setActionError(null);
    setBusyAction('start');
    try {
      const next = await window.sellnoww.workflow.startBatch();
      setSnapshot(next);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo iniciar la republicación.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelBatch = async () => {
    setActionError(null);
    setBusyAction('cancel');
    try {
      const next = await window.sellnoww.workflow.cancelBatch();
      setSnapshot(next);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo cancelar la ejecución.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReset = async () => {
    setActionError(null);
    setBusyAction('reset');
    try {
      const next = await window.sellnoww.workflow.reset();
      setSnapshot(next);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo volver a la pantalla inicial.',
      );
    } finally {
      setBusyAction(null);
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

  const isExecuting = snapshot.state === 'executing' || snapshot.state === 'cancelling';
  const isResultState =
    snapshot.state === 'completed' ||
    snapshot.state === 'completed_with_errors' ||
    snapshot.state === 'cancelled' ||
    snapshot.state === 'manual_review_required';
  const isConnected = snapshot.connection.connected && snapshot.connection.authorized;
  const isConnecting =
    snapshot.state === 'connection_pending' || (busyAction === 'connect' && !isConnected);
  const visibleError = actionError ?? snapshot.errorMessage;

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

      <main className="flex flex-1 items-center justify-center overflow-y-auto px-6 py-8">
        <div className="w-full max-w-[400px]">
          {!isExecuting && !isResultState && (
            <div className="space-y-6">
              <div className="space-y-2 text-center">
                <h1 className="text-[28px] leading-tight font-bold tracking-tight text-[#f3f5f3]">
                  Republica tus anuncios
                </h1>
                <p className="text-[15px] text-[#98a098]">
                  Todos tus anuncios en un solo clic.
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
                        : snapshot.state === 'integration_unavailable'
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
                <Button
                  data-testid="connect-btn"
                  variant={isConnected ? 'secondary' : 'outline'}
                  size="lg"
                  className="h-11 w-full justify-center text-sm font-medium"
                  disabled={!snapshot.canConnect || isConnecting || busyAction === 'start'}
                  onClick={() => void handleConnect()}
                >
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <LogIn className="h-4 w-4" />
                  )}
                  {isConnecting ? 'Conectando...' : 'Iniciar sesión en Wallapop'}
                </Button>

                <Button
                  data-testid="republish-btn"
                  variant="primary"
                  size="lg"
                  className="h-12 w-full justify-center text-[15px] font-semibold"
                  disabled={!snapshot.canExecute || isConnecting || busyAction === 'start'}
                  onClick={() => void handleStartBatch()}
                >
                  <RefreshCw className="h-4 w-4" />
                  Republicar todos los anuncios
                </Button>
              </div>
            </div>
          )}

          {isExecuting && snapshot.progress && (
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
                onClick={() => void handleCancelBatch()}
              >
                {snapshot.state === 'cancelling' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Ban className="h-4 w-4" />
                )}
                {snapshot.state === 'cancelling' ? 'Cancelando...' : 'Cancelar'}
              </Button>
            </div>
          )}

          {isResultState && snapshot.result && (
            <div data-testid="result-view" data-outcome={snapshot.result.outcome} className="space-y-6">
              <div className="space-y-2.5 text-center">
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
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-4">
                  <div className="text-xs text-[#98a098]">Completados</div>
                  <div
                    data-testid="metric-completed"
                    className="mt-1 text-2xl font-bold text-[#B9FA58] tabular-nums"
                  >
                    {snapshot.result.completedListings}
                  </div>
                </div>
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-4">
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
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-4">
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
                <div className="rounded-xl border border-[#252925] bg-[#161816] p-4">
                  <div className="text-xs text-[#98a098]">Sin procesar</div>
                  <div
                    data-testid="metric-unprocessed"
                    className="mt-1 text-2xl font-bold text-[#d4dad4] tabular-nums"
                  >
                    {snapshot.result.cancelledOrUnprocessed}
                  </div>
                </div>
              </div>

              <Button
                data-testid="reset-btn"
                variant="secondary"
                size="lg"
                className="h-11 w-full justify-center"
                disabled={busyAction !== null}
                onClick={() => void handleReset()}
              >
                <RotateCcw className="h-4 w-4" />
                Volver al inicio
              </Button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
