import { Download, FolderOpen, Info, Upload } from 'lucide-react';
import { useState } from 'react';
import type { AppSettingsInfo } from '@shared/types';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Card, Input } from '@/components/ui/primitives';

interface SettingsPageProps {
  settings: AppSettingsInfo | null;
  onUpdateSettings: (input: { reminderTime?: string; remindersEnabled?: boolean }) => Promise<void>;
  onOpenDataFolder: () => Promise<void>;
  onExportBackup: () => Promise<void>;
  onImportBackup: () => Promise<void>;
}

export function SettingsPage({
  settings,
  onUpdateSettings,
  onOpenDataFolder,
  onExportBackup,
  onImportBackup,
}: SettingsPageProps) {
  const [reminderTime, setReminderTime] = useState(settings?.reminderTime ?? '09:00');
  const [remindersEnabled, setRemindersEnabled] = useState(settings?.remindersEnabled ?? true);
  const [saving, setSaving] = useState(false);
  const [confirmImport, setConfirmImport] = useState(false);

  const handleSaveReminder = async (nextEnabled?: boolean, nextTime?: string) => {
    setSaving(true);
    try {
      await onUpdateSettings({
        remindersEnabled: nextEnabled ?? remindersEnabled,
        reminderTime: nextTime ?? reminderTime,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f3]">Ajustes</h1>
        <p className="mt-1 text-sm text-[#8a928a]">
          Preferencias locales, copias de seguridad e información de la aplicación.
        </p>
      </header>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-[#f3f5f3]">Recordatorio diario en la aplicación</h2>
        <p className="mt-1 text-xs text-[#8a928a]">
          Muestra un aviso dentro de Sellnoww a partir de la hora indicada cuando tengas anuncios seleccionados.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2.5 text-sm text-[#c2c9c2] cursor-pointer">
            <input
              type="checkbox"
              checked={remindersEnabled}
              onChange={(e) => {
                setRemindersEnabled(e.target.checked);
                void handleSaveReminder(e.target.checked, reminderTime);
              }}
              className="h-4 w-4 accent-[#B9FA58] cursor-pointer"
            />
            Activar recordatorios mientras Sellnoww esté abierta
          </label>

          <div className="flex items-center gap-2">
            <Input
              type="time"
              value={reminderTime}
              onChange={(e) => setReminderTime(e.target.value)}
              disabled={!remindersEnabled || saving}
              className="w-32"
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={!remindersEnabled || saving || reminderTime === settings?.reminderTime}
              onClick={() => void handleSaveReminder(remindersEnabled, reminderTime)}
            >
              Guardar hora
            </Button>
          </div>
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-lg border border-[#252925] bg-[#121412] px-3 py-2.5 text-xs text-[#8a928a]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#98a098]" />
          <span>
            No se crean servicios en segundo plano ni tareas programadas en Windows. Los recordatorios nunca ejecutan acciones automáticas en Wallapop.
          </span>
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-[#f3f5f3]">Almacenamiento local y copias</h2>
        <p className="mt-1 text-xs text-[#8a928a]">
          Todos tus anuncios, fotografías e historial se guardan únicamente en este equipo.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#222622] bg-[#121412] px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <span className="block text-[11px] uppercase tracking-wider text-[#697069]">
              Ubicación de datos
            </span>
            <code className="block truncate text-xs text-[#d9ded9]">
              {settings?.dataDir ?? 'Cargando...'}
            </code>
          </div>
          <Button variant="outline" size="sm" onClick={() => void onOpenDataFolder()}>
            <FolderOpen className="h-3.5 w-3.5" />
            Abrir carpeta
          </Button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2.5">
          <Button variant="secondary" onClick={() => void onExportBackup()}>
            <Download className="h-4 w-4" />
            Exportar copia de seguridad
          </Button>
          <Button variant="outline" onClick={() => setConfirmImport(true)}>
            <Upload className="h-4 w-4" />
            Importar copia de seguridad
          </Button>
        </div>
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <p className="text-sm font-medium text-[#f3f5f3]">Sellnoww Desktop</p>
          <p className="text-xs text-[#737b73]">
            Sin telemetría, sin sincronización en la nube y sin credenciales guardadas.
          </p>
        </div>
        <span className="rounded-md border border-[#2a2f2a] bg-[#121412] px-2.5 py-1 text-xs font-medium text-[#c2c9c2] tabular-nums">
          v{settings?.appVersion ?? '0.1.0'}
        </span>
      </Card>

      <ConfirmDialog
        open={confirmImport}
        title="¿Restaurar copia de seguridad?"
        description="Se reemplazarán los anuncios, fotografías, ajustes e historial locales actuales por el contenido validado de la copia seleccionada."
        confirmLabel="Seleccionar copia"
        onCancel={() => setConfirmImport(false)}
        onConfirm={() => {
          setConfirmImport(false);
          void onImportBackup();
        }}
      />
    </div>
  );
}
