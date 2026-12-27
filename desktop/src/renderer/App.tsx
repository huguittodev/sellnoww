import { AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { HistoryEntry, Listing, RepublicationRun } from '@shared/schemas';
import type {
  AppSettingsInfo,
  MarketplaceProviderStatus,
  StorageRecoveryNotice,
} from '@shared/types';
import { Sidebar, type NavPage } from '@/components/Sidebar';
import { Button } from '@/components/ui/button';
import { AssistedPrepModal } from '@/features/AssistedPrepModal';
import { ListingFormModal } from '@/features/ListingFormModal';
import { getTodayLocalIsoDate, isReminderDueNow } from '@/lib/utils';
import { DashboardPage } from '@/pages/DashboardPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { ListingsPage } from '@/pages/ListingsPage';
import { SettingsPage } from '@/pages/SettingsPage';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

const REQUIRED_NAMESPACES = [
  'listings',
  'photos',
  'settings',
  'history',
  'backup',
  'clipboard',
  'shell',
  'system',
  'republication',
] as const;

function inspectBridge(): { ok: true } | { ok: false; detail: string } {
  const bridge = (window as unknown as { sellnoww?: Record<string, unknown> }).sellnoww;
  if (!bridge || typeof bridge !== 'object') {
    return {
      ok: false,
      detail: 'El puente IPC (window.sellnoww) no se cargó en el proceso de interfaz.',
    };
  }
  const missing = REQUIRED_NAMESPACES.filter(
    (ns) => !bridge[ns] || typeof bridge[ns] !== 'object',
  );
  if (missing.length > 0) {
    return {
      ok: false,
      detail: `Faltan módulos requeridos en el puente IPC: ${missing.join(', ')}.`,
    };
  }
  return { ok: true };
}

export function App() {
  const [activePage, setActivePage] = useState<NavPage>('inicio');
  const [listings, setListings] = useState<Listing[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [settings, setSettings] = useState<AppSettingsInfo | null>(null);
  const [providersStatus, setProvidersStatus] = useState<MarketplaceProviderStatus[]>([]);
  const [republicationRuns, setRepublicationRuns] = useState<RepublicationRun[]>([]);
  const [simulating, setSimulating] = useState(false);
  const [recoveryNotices, setRecoveryNotices] = useState<StorageRecoveryNotice[]>([]);
  const [loading, setLoading] = useState(true);
  const [startupError, setStartupError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editingListing, setEditingListing] = useState<Listing | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [nextListings, nextHistory, nextSettings, notices, nextProviders, nextRuns] =
        await Promise.all([
          window.sellnoww.listings.list(),
          window.sellnoww.history.list(),
          window.sellnoww.settings.get(),
          window.sellnoww.settings.getRecoveryNotices(),
          window.sellnoww.republication.getProvidersStatus(),
          window.sellnoww.republication.listRuns(),
        ]);
      setListings(nextListings);
      setHistory(nextHistory);
      setSettings(nextSettings);
      setRecoveryNotices(notices);
      setProvidersStatus(nextProviders);
      setRepublicationRuns(nextRuns);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al cargar los datos locales.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const check = inspectBridge();
      if (!check.ok) {
        if (active) {
          setStartupError(check.detail);
          setLoading(false);
        }
        return;
      }
      try {
        const health = await window.sellnoww.system.health();
        if (!health.ok || !health.storageReady) {
          throw new Error('El almacenamiento local no está disponible.');
        }
        const [nextListings, nextHistory, nextSettings, notices, nextProviders, nextRuns] =
          await Promise.all([
            window.sellnoww.listings.list(),
            window.sellnoww.history.list(),
            window.sellnoww.settings.get(),
            window.sellnoww.settings.getRecoveryNotices(),
            window.sellnoww.republication.getProvidersStatus(),
            window.sellnoww.republication.listRuns(),
          ]);
        if (!active) return;
        setStartupError(null);
        setListings(nextListings);
        setHistory(nextHistory);
        setSettings(nextSettings);
        setRecoveryNotices(notices);
        setProvidersStatus(nextProviders);
        setRepublicationRuns(nextRuns);
      } catch (err) {
        if (active) {
          setStartupError(
            err instanceof Error ? err.message : 'Error al verificar el estado interno de Sellnoww.',
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [retryToken]);

  const selectedListings = useMemo(
    () => listings.filter((item) => item.selected),
    [listings],
  );

  const reminderDue = useMemo(() => {
    if (!settings?.remindersEnabled || selectedListings.length === 0) return false;
    const today = getTodayLocalIsoDate();
    if (settings.lastReminderDate === today) return false;
    return isReminderDueNow(settings.reminderTime);
  }, [settings, selectedListings.length]);

  const upsertLocalListing = useCallback((saved: Listing) => {
    setListings((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      const next = exists
        ? prev.map((item) => (item.id === saved.id ? saved : item))
        : [saved, ...prev];
      return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, []);

  const handleOpenWallapop = async (url?: string) => {
    try {
      await window.sellnoww.shell.openWallapop(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo abrir Wallapop.', 'error');
    }
  };

  const handleToggleSelected = async (id: string, selected: boolean) => {
    try {
      const updated = await window.sellnoww.listings.toggleSelected(id, selected);
      upsertLocalListing(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo actualizar la selección.', 'error');
    }
  };

  const handleSetAllSelected = async (selected: boolean) => {
    try {
      const updated = await window.sellnoww.listings.setAllSelected(selected);
      setListings(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo actualizar la selección.', 'error');
    }
  };

  const handleDeleteLocal = async (id: string) => {
    try {
      await window.sellnoww.listings.delete(id);
      setListings((prev) => prev.filter((item) => item.id !== id));
      notify('Anuncio local eliminado.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo eliminar el anuncio local.', 'error');
    }
  };

  const handleCompletePrep = async (listingId: string) => {
    try {
      const entry = await window.sellnoww.history.completeAssistedPreparation(listingId);
      setHistory((prev) => [entry, ...prev]);
      const nextSettings = await window.sellnoww.settings.get();
      setSettings(nextSettings);
      notify('Preparación asistida registrada en el historial.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo registrar la preparación.', 'error');
    }
  };

  const handleUpdateSettings = async (input: {
    reminderTime?: string;
    remindersEnabled?: boolean;
  }) => {
    try {
      const next = await window.sellnoww.settings.update(input);
      setSettings(next);
      notify('Ajustes guardados.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudieron guardar los ajustes.', 'error');
    }
  };

  const handleOpenDataFolder = async () => {
    try {
      await window.sellnoww.settings.openDataFolder();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo abrir la carpeta de datos.', 'error');
    }
  };

  const handleExportBackup = async () => {
    try {
      const res = await window.sellnoww.settings.exportBackup();
      if (!res.canceled) {
        const nextHistory = await window.sellnoww.history.list();
        setHistory(nextHistory);
        notify(`Copia exportada (${res.listingCount ?? 0} anuncios, ${res.photoCount ?? 0} fotos).`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al exportar la copia.', 'error');
    }
  };

  const handleImportBackup = async () => {
    try {
      const res = await window.sellnoww.settings.importBackup();
      if (!res.canceled) {
        await refreshAll();
        notify(`Copia restaurada (${res.listingCount ?? 0} anuncios, ${res.photoCount ?? 0} fotos).`, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'La copia de seguridad no es válida.', 'error');
    }
  };

  const handleRunSimulatedRepublication = async () => {
    const ids = selectedListings.map((l) => l.id);
    if (ids.length === 0) return;
    setSimulating(true);
    try {
      const results = await window.sellnoww.republication.runSimulated(ids);
      const nextRuns = await window.sellnoww.republication.listRuns();
      setRepublicationRuns(nextRuns);
      const completed = results.filter((r) => r.ok).length;
      const failed = results.length - completed;
      if (failed === 0) {
        notify(`Simulación local completada (${completed} anuncio(s)). Wallapop real no fue modificado.`, 'success');
      } else {
        const firstReason = results.find((r) => !r.ok)?.message ?? 'Revisa el historial.';
        notify(`Simulación: ${completed} OK, ${failed} bloqueada(s)/fallida(s). ${firstReason}`, 'error');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo ejecutar la simulación local.', 'error');
    } finally {
      setSimulating(false);
    }
  };

  const handleResolveManualReview = async (runId: string) => {
    try {
      await window.sellnoww.republication.resolveManualReview(runId, 'Revisado desde el panel local');
      const nextRuns = await window.sellnoww.republication.listRuns();
      setRepublicationRuns(nextRuns);
      notify('Revisión manual registrada.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo registrar la revisión.', 'error');
    }
  };

  if (startupError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#101110] p-6 text-[#f3f5f3]">
        <div className="w-full max-w-lg rounded-xl border border-red-500/30 bg-[#161816] p-6">
          <div className="mb-3 flex items-center gap-2.5 text-red-300">
            <AlertCircle className="h-5 w-5 shrink-0" />
            <h1 className="text-base font-semibold">No se pudo iniciar Sellnoww correctamente</h1>
          </div>
          <p className="text-sm leading-relaxed text-[#b4bcb4]">
            La comunicación segura entre la interfaz y el proceso principal falló. Por seguridad, no se ejecutó ninguna acción.
          </p>
          <div className="mt-4 rounded-lg border border-[#252925] bg-[#121412] px-3.5 py-2.5 font-mono text-xs text-red-200">
            {startupError}
          </div>
          <p className="mt-3 text-xs text-[#737b73]">
            Revisa el archivo de registro local (<code className="text-[#b4bcb4]">logs/sellnoww.log</code>) en la carpeta de datos de la aplicación o reinstala el paquete v0.1.1.
          </p>
          <div className="mt-5 flex justify-end">
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setLoading(true);
                setStartupError(null);
                setRetryToken((t) => t + 1);
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reintentar
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#101110] text-[#f3f5f3]">
      <Sidebar
        activePage={activePage}
        onNavigate={setActivePage}
        selectedCount={selectedListings.length}
        reminderDue={reminderDue}
      />

      <main className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-5xl">
          {recoveryNotices.length > 0 && (
            <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              Se detectó y recuperó un archivo local dañado ({recoveryNotices.map((n) => n.store).join(', ')}). El archivo anterior se conservó como copia de seguridad en la carpeta de datos.
            </div>
          )}

          {loading ? (
            <div className="flex h-[60vh] items-center justify-center text-sm text-[#737b73]">
              Cargando datos locales...
            </div>
          ) : activePage === 'inicio' ? (
            <DashboardPage
              listings={listings}
              history={history}
              settings={settings}
              providersStatus={providersStatus}
              republicationRuns={republicationRuns}
              simulating={simulating}
              reminderDue={reminderDue}
              onOpenWallapop={() => handleOpenWallapop()}
              onStartPrep={() => setPrepOpen(true)}
              onRunSimulated={handleRunSimulatedRepublication}
              onResolveManualReview={handleResolveManualReview}
              onNewListing={() => {
                setEditingListing(null);
                setFormOpen(true);
              }}
              onGoListings={() => setActivePage('anuncios')}
              onGoHistory={() => setActivePage('historial')}
            />
          ) : activePage === 'anuncios' ? (
            <ListingsPage
              listings={listings}
              onNewListing={() => {
                setEditingListing(null);
                setFormOpen(true);
              }}
              onEditListing={(listing) => {
                setEditingListing(listing);
                setFormOpen(true);
              }}
              onToggleSelected={handleToggleSelected}
              onSetAllSelected={handleSetAllSelected}
              onDeleteLocal={handleDeleteLocal}
              onStartPrep={() => setPrepOpen(true)}
            />
          ) : activePage === 'historial' ? (
            <HistoryPage
              entries={history}
              republicationRuns={republicationRuns}
              onResolveManualReview={handleResolveManualReview}
            />
          ) : (
            <SettingsPage
              key={settings?.updatedAt ?? 'loading'}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onOpenDataFolder={handleOpenDataFolder}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
            />
          )}
        </div>
      </main>

      <ListingFormModal
        key={formOpen ? (editingListing?.id ?? 'new') : 'closed'}
        open={formOpen}
        editingListing={editingListing}
        onClose={() => setFormOpen(false)}
        onSaved={upsertLocalListing}
        onNotify={notify}
      />

      <AssistedPrepModal
        key={prepOpen ? 'prep-open' : 'prep-closed'}
        open={prepOpen}
        listings={selectedListings}
        onClose={() => setPrepOpen(false)}
        onCompleted={handleCompletePrep}
        onOpenWallapop={handleOpenWallapop}
        onNotify={notify}
      />

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium shadow-xl ${
            toast.tone === 'error'
              ? 'border-red-500/35 bg-[#231414] text-red-200'
              : 'border-[#B9FA58]/30 bg-[#171b15] text-[#e7f7cc]'
          }`}
          role="status"
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-300" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#B9FA58]" />
          )}
          {toast.message}
        </div>
      )}
    </div>
  );
}
