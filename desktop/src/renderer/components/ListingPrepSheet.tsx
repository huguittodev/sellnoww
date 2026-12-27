import { useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CONDITION_LABELS,
  LISTING_CONDITIONS,
  formatMinorUnitsEur,
  parseEurToMinorUnits,
  type Listing,
  type ListingCondition,
} from '@shared/schemas';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/primitives';

function mediaUrl(relativePath: string): string {
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `sellnoww-media://photo/${clean}`;
}

function attributesToLines(attrs: Record<string, string>): string {
  return Object.entries(attrs)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function linesToAttributes(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().slice(0, 60);
    const val = line.slice(idx + 1).trim().slice(0, 200);
    if (key && val) {
      result[key] = val;
    }
  }
  return result;
}

interface ListingFormState {
  id: string | null;
  title: string;
  description: string;
  priceText: string;
  category: string;
  condition: ListingCondition;
  originalUrl: string;
  attributesText: string;
}

const EMPTY_FORM: ListingFormState = {
  id: null,
  title: '',
  description: '',
  priceText: '',
  category: '',
  condition: 'buen_estado',
  originalUrl: '',
  attributesText: '',
};

interface ListingPrepSheetProps {
  listings: Listing[];
  onRefresh: () => Promise<void>;
  onClose: () => void;
}

export function ListingPrepSheet({ listings, onRefresh, onClose }: ListingPrepSheetProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ListingFormState>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setFeedback(null);
    setFormOpen(true);
  };

  const openEdit = (item: Listing) => {
    setForm({
      id: item.id,
      title: item.title,
      description: item.description,
      priceText: (item.priceMinor / 100).toFixed(2).replace('.', ','),
      category: item.category,
      condition: item.condition,
      originalUrl: item.originalUrl,
      attributesText: attributesToLines(item.attributes),
    });
    setFeedback(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const priceMinor = parseEurToMinorUnits(form.priceText);
    if (priceMinor === null || priceMinor <= 0) {
      setFeedback({ kind: 'err', text: 'Introduce un precio válido mayor que 0 EUR (ej. 25,00).' });
      return;
    }
    if (!form.title.trim() || !form.category.trim()) {
      setFeedback({ kind: 'err', text: 'El título y la categoría son obligatorios.' });
      return;
    }

    setBusy(true);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        priceMinor,
        category: form.category.trim(),
        condition: form.condition,
        originalUrl: form.originalUrl.trim(),
        attributes: linesToAttributes(form.attributesText),
      };
      if (form.id) {
        await window.sellnoww.listings.update({ id: form.id, ...payload });
        setFeedback({ kind: 'ok', text: 'Anuncio actualizado.' });
      } else {
        await window.sellnoww.listings.create({ ...payload, selected: true });
        setFeedback({ kind: 'ok', text: 'Anuncio guardado localmente.' });
      }
      await onRefresh();
      setFormOpen(false);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo guardar el anuncio.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (item: Listing) => {
    setBusy(true);
    try {
      await window.sellnoww.listings.toggleSelected(item.id, !item.selected);
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cambiar la selección.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (item: Listing) => {
    setBusy(true);
    try {
      await window.sellnoww.listings.delete(item.id);
      setFeedback({ kind: 'ok', text: `Anuncio "${item.title}" eliminado de Sellnoww.` });
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo eliminar el anuncio.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddPhotos = async (listingId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.sellnoww.listings.addPhotos(listingId);
      if (res.rejectedReasons.length > 0) {
        setFeedback({ kind: 'err', text: res.rejectedReasons[0] });
      } else if (res.addedCount > 0) {
        setFeedback({ kind: 'ok', text: `${res.addedCount} fotografía(s) añadida(s).` });
      }
      await onRefresh();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Error añadiendo fotografías.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMovePhoto = async (item: Listing, index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= item.photos.length) return;
    const ids = item.photos.map((p) => p.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved);
    setBusy(true);
    try {
      await window.sellnoww.listings.reorderPhotos(item.id, ids);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRemovePhoto = async (listingId: string, photoId: string) => {
    setBusy(true);
    try {
      await window.sellnoww.listings.removePhoto(listingId, photoId);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.sellnoww.backup.export();
      if (!res.canceled) {
        setFeedback({
          kind: 'ok',
          text: `Copia exportada (${res.listingCount ?? 0} anuncios, ${res.photoCount ?? 0} fotos).`,
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo exportar la copia.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await window.sellnoww.backup.import();
      if (!res.canceled) {
        setFeedback({
          kind: 'ok',
          text: `Copia restaurada (${res.listingCount ?? 0} anuncios, ${res.photoCount ?? 0} fotos).`,
        });
        await onRefresh();
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'No se pudo importar la copia.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (formOpen) {
    return (
      <div data-testid="listing-prep-form" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#98a098] hover:text-[#f3f5f3] cursor-pointer"
            onClick={() => setFormOpen(false)}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Volver a la lista
          </button>
          <h2 className="text-sm font-semibold text-[#f3f5f3]">
            {form.id ? 'Editar anuncio' : 'Nuevo anuncio local'}
          </h2>
        </div>

        {feedback && (
          <div
            role="alert"
            className={`rounded-xl border px-3 py-2 text-xs ${
              feedback.kind === 'err'
                ? 'border-[#522727] bg-[#221515] text-[#fca5a5]'
                : 'border-[#B9FA58]/30 bg-[#161a15] text-[#B9FA58]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-title">
              Título *
            </label>
            <Input
              id="prep-title"
              data-testid="prep-title-input"
              required
              maxLength={120}
              placeholder="Ej. Auriculares inalámbricos"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-desc">
              Descripción
            </label>
            <Textarea
              id="prep-desc"
              data-testid="prep-description-input"
              className="min-h-[84px]"
              maxLength={4000}
              placeholder="Estado, accesorios, detalles..."
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-price">
                Precio (EUR) *
              </label>
              <Input
                id="prep-price"
                data-testid="prep-price-input"
                required
                placeholder="25,00"
                value={form.priceText}
                onChange={(e) => setForm({ ...form, priceText: e.target.value })}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-condition">
                Estado *
              </label>
              <Select
                id="prep-condition"
                data-testid="prep-condition-select"
                value={form.condition}
                onChange={(e) => setForm({ ...form, condition: e.target.value as ListingCondition })}
              >
                {LISTING_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {CONDITION_LABELS[c]}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-category">
              Categoría *
            </label>
            <Input
              id="prep-category"
              data-testid="prep-category-input"
              required
              maxLength={80}
              placeholder="Ej. Tecnología y electrónica"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-url">
              URL del anuncio original (opcional, HTTPS wallapop.com)
            </label>
            <Input
              id="prep-url"
              data-testid="prep-url-input"
              placeholder="https://es.wallapop.com/item/..."
              value={form.originalUrl}
              onChange={(e) => setForm({ ...form, originalUrl: e.target.value })}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-[#98a098]" htmlFor="prep-attrs">
              Atributos adicionales (opcional, uno por línea: clave: valor)
            </label>
            <Textarea
              id="prep-attrs"
              className="min-h-[60px]"
              placeholder={'marca: Sony\ncolor: Negro'}
              value={form.attributesText}
              onChange={(e) => setForm({ ...form, attributesText: e.target.value })}
            />
          </div>

          <div className="flex gap-2.5 pt-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => setFormOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              data-testid="prep-save-btn"
              type="submit"
              variant="primary"
              className="flex-1"
              disabled={busy}
            >
              Guardar anuncio
            </Button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div data-testid="listing-prep-sheet" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-[#f3f5f3]">Anuncios preparados</h2>
          <p className="text-xs text-[#98a098]">
            Se guardan solo en tu equipo para no volver a escribirlos cada día.
          </p>
        </div>
        <Button data-testid="prep-done-btn" variant="secondary" size="sm" onClick={onClose}>
          Listo
        </Button>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`rounded-xl border px-3 py-2 text-xs ${
            feedback.kind === 'err'
              ? 'border-[#522727] bg-[#221515] text-[#fca5a5]'
              : 'border-[#B9FA58]/30 bg-[#161a15] text-[#B9FA58]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          data-testid="prep-new-btn"
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={openCreate}
        >
          <Plus className="h-3.5 w-3.5" />
          Añadir anuncio
        </Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void handleExport()}>
          <Download className="h-3.5 w-3.5" />
          Exportar copia
        </Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => void handleImport()}>
          <Upload className="h-3.5 w-3.5" />
          Importar copia
        </Button>
      </div>

      {listings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#2a2f2a] bg-[#161816] px-4 py-8 text-center text-sm text-[#98a098]">
          Aún no tienes anuncios guardados. Pulsa «Añadir anuncio» o importa una copia local.
        </div>
      ) : (
        <div className="space-y-3">
          {listings.map((item) => (
            <div
              key={item.id}
              data-testid={`prep-item-${item.id}`}
              className="rounded-xl border border-[#252925] bg-[#161816] p-3.5 space-y-2.5"
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ${item.title}`}
                  checked={item.selected}
                  disabled={busy}
                  onChange={() => void handleToggle(item)}
                  className="mt-1 h-4 w-4 accent-[#B9FA58] cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="truncate text-sm font-semibold text-[#f3f5f3]">{item.title}</div>
                    <div className="shrink-0 text-xs font-semibold text-[#B9FA58] tabular-nums">
                      {formatMinorUnitsEur(item.priceMinor)}
                    </div>
                  </div>
                  <div className="text-[11px] text-[#98a098]">
                    {item.category} · {CONDITION_LABELS[item.condition]} · {item.photos.length} foto(s)
                  </div>
                </div>
              </div>

              {item.photos.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {item.photos.map((photo, idx) => (
                    <div
                      key={photo.id}
                      className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#252925] bg-[#101110]"
                    >
                      <img
                        src={mediaUrl(photo.relativePath)}
                        alt={photo.originalName}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/70 px-0.5 py-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          aria-label="Mover foto a la izquierda"
                          disabled={idx === 0 || busy}
                          onClick={() => void handleMovePhoto(item, idx, -1)}
                          className="text-white disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronLeft className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="Quitar foto"
                          disabled={busy}
                          onClick={() => void handleRemovePhoto(item.id, photo.id)}
                          className="text-red-300 cursor-pointer"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Mover foto a la derecha"
                          disabled={idx === item.photos.length - 1 || busy}
                          onClick={() => void handleMovePhoto(item, idx, 1)}
                          className="text-white disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleAddPhotos(item.id)}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Fotos
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void window.sellnoww.listings.openPhotoFolder(item.id)}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Carpeta
                </Button>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => openEdit(item)}>
                  <Pencil className="h-3.5 w-3.5" />
                  Editar
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-[#fca5a5] hover:bg-[#2a1717]"
                  disabled={busy}
                  onClick={() => void handleDelete(item)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
