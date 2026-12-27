import { ArrowLeft, ArrowRight, ImagePlus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import {
  CONDITION_LABELS,
  LISTING_CONDITIONS,
  MAX_PHOTOS_PER_LISTING,
  parseEurToMinorUnits,
  type Listing,
  type ListingCondition,
} from '@shared/schemas';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/primitives';
import { getManagedPhotoUrl } from '@/lib/utils';

const SUGGESTED_CATEGORIES = [
  'Tecnología y electrónica',
  'Móviles y telefonía',
  'Informática',
  'Consolas y videojuegos',
  'Hogar y jardín',
  'Moda y accesorios',
  'Deporte y ocio',
  'Motor y accesorios',
  'Coleccionismo',
  'Otros',
];

interface ListingFormModalProps {
  open: boolean;
  editingListing: Listing | null;
  onClose: () => void;
  onSaved: (listing: Listing) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

export function ListingFormModal({
  open,
  editingListing,
  onClose,
  onSaved,
  onNotify,
}: ListingFormModalProps) {
  const [title, setTitle] = useState(editingListing?.title ?? '');
  const [description, setDescription] = useState(editingListing?.description ?? '');
  const [priceText, setPriceText] = useState(
    editingListing ? (editingListing.priceMinor / 100).toFixed(2).replace('.', ',') : '',
  );
  const [category, setCategory] = useState(editingListing?.category ?? SUGGESTED_CATEGORIES[0]);
  const [condition, setCondition] = useState<ListingCondition>(
    editingListing?.condition ?? 'buen_estado',
  );
  const [originalUrl, setOriginalUrl] = useState(editingListing?.originalUrl ?? '');
  const [brandAttr, setBrandAttr] = useState(editingListing?.attributes.marca ?? '');
  const [selected, setSelected] = useState(editingListing?.selected ?? true);
  const [photos, setPhotos] = useState<Listing['photos']>(
    editingListing ? [...editingListing.photos].sort((a, b) => a.order - b.order) : [],
  );
  const [currentListingId, setCurrentListingId] = useState<string | null>(
    editingListing?.id ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const ensureSavedListingId = async (): Promise<string | null> => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Introduce un título antes de guardar o añadir fotografías.');
      return null;
    }
    const priceMinor = parseEurToMinorUnits(priceText);
    if (priceMinor === null) {
      setError('Introduce un precio válido en euros (por ejemplo: 45 o 45,90).');
      return null;
    }
    const attributes: Record<string, string> = {};
    if (brandAttr.trim()) {
      attributes.marca = brandAttr.trim();
    }
    setError(null);

    if (currentListingId) {
      const updated = await window.sellnoww.listings.update({
        id: currentListingId,
        title: trimmedTitle,
        description,
        priceMinor,
        category,
        condition,
        originalUrl,
        attributes,
        selected,
      });
      setPhotos([...updated.photos].sort((a, b) => a.order - b.order));
      onSaved(updated);
      return updated.id;
    }

    const created = await window.sellnoww.listings.create({
      title: trimmedTitle,
      description,
      priceMinor,
      category,
      condition,
      originalUrl,
      attributes,
      selected,
    });
    setCurrentListingId(created.id);
    onSaved(created);
    return created.id;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const savedId = await ensureSavedListingId();
      if (savedId) {
        onNotify(editingListing ? 'Anuncio actualizado localmente.' : 'Anuncio guardado localmente.', 'success');
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el anuncio.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPhotos = async () => {
    setSaving(true);
    try {
      const id = await ensureSavedListingId();
      if (!id) return;
      const result = await window.sellnoww.listings.addPhotos(id);
      setPhotos([...result.listing.photos].sort((a, b) => a.order - b.order));
      onSaved(result.listing);
      if (result.addedCount > 0) {
        onNotify(`${result.addedCount} fotografía(s) copiadas al almacén local.`, 'success');
      }
      if (result.rejectedReasons.length > 0) {
        setError(result.rejectedReasons.join(' · '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron añadir las fotografías.');
    } finally {
      setSaving(false);
    }
  };

  const handleMovePhoto = async (index: number, delta: -1 | 1) => {
    if (!currentListingId) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= photos.length) return;
    const nextOrder = [...photos];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);
    setPhotos(nextOrder.map((p, i) => ({ ...p, order: i })));
    try {
      const updated = await window.sellnoww.listings.reorderPhotos(
        currentListingId,
        nextOrder.map((p) => p.id),
      );
      setPhotos([...updated.photos].sort((a, b) => a.order - b.order));
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reordenar las fotografías.');
    }
  };

  const handleRemovePhoto = async (photoId: string) => {
    if (!currentListingId) return;
    try {
      const updated = await window.sellnoww.listings.removePhoto(currentListingId, photoId);
      setPhotos([...updated.photos].sort((a, b) => a.order - b.order));
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la fotografía.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#2b302b] bg-[#161816] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#252925] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#f3f5f3]">
              {editingListing ? 'Editar anuncio local' : 'Nuevo anuncio local'}
            </h2>
            <p className="text-xs text-[#737b73]">
              Guarda los datos y una copia segura de las fotos en este equipo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#737b73] hover:bg-[#222622] hover:text-[#f3f5f3] cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Título *</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Sony WH-1000XM5 como nuevos"
              maxLength={120}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Precio (EUR) *</label>
              <Input
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                placeholder="190,00"
                inputMode="decimal"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Estado *</label>
              <Select
                value={condition}
                onChange={(e) => setCondition(e.target.value as ListingCondition)}
              >
                {LISTING_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {CONDITION_LABELS[c]}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Marca (opcional)</label>
              <Input
                value={brandAttr}
                onChange={(e) => setBrandAttr(e.target.value)}
                placeholder="Ej. Sony"
                maxLength={60}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Categoría *</label>
              <Select value={category} onChange={(e) => setCategory(e.target.value)}>
                {SUGGESTED_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">
                URL original en Wallapop (opcional)
              </label>
              <Input
                value={originalUrl}
                onChange={(e) => setOriginalUrl(e.target.value)}
                placeholder="https://es.wallapop.com/item/..."
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#b4bcb4]">Descripción</label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Incluye detalles, estado real, envío, accesorios..."
              maxLength={4000}
              rows={4}
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-xs font-medium text-[#b4bcb4]">
                Fotografías guardadas ({photos.length}/{MAX_PHOTOS_PER_LISTING})
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleAddPhotos()}
                disabled={saving || photos.length >= MAX_PHOTOS_PER_LISTING}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Añadir fotos
              </Button>
            </div>

            {photos.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2b302b] bg-[#121412] px-4 py-6 text-center text-xs text-[#737b73]">
                Las fotos seleccionadas se copian localmente. Aunque borres o muevas el archivo original, seguirán seguras aquí.
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
                {photos.map((photo, index) => (
                  <div
                    key={photo.id}
                    className="group relative overflow-hidden rounded-lg border border-[#2a2f2a] bg-[#121412]"
                  >
                    <img
                      src={getManagedPhotoUrl(photo.relativePath)}
                      alt={photo.originalName}
                      className="h-24 w-full object-cover"
                    />
                    <span className="absolute left-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-[#f3f5f3]">
                      {index === 0 ? 'Principal' : `#${index + 1}`}
                    </span>
                    <div className="flex items-center justify-between border-t border-[#222622] bg-[#141614] px-1 py-1">
                      <div className="flex gap-0.5">
                        <button
                          type="button"
                          onClick={() => void handleMovePhoto(index, -1)}
                          disabled={index === 0}
                          className="rounded p-0.5 text-[#98a098] hover:bg-[#232723] hover:text-[#f3f5f3] disabled:opacity-25 cursor-pointer"
                          title="Mover antes"
                        >
                          <ArrowLeft className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMovePhoto(index, 1)}
                          disabled={index === photos.length - 1}
                          className="rounded p-0.5 text-[#98a098] hover:bg-[#232723] hover:text-[#f3f5f3] disabled:opacity-25 cursor-pointer"
                          title="Mover después"
                        >
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemovePhoto(photo.id)}
                        className="rounded p-0.5 text-[#98a098] hover:bg-[#2a1717] hover:text-[#fca5a5] cursor-pointer"
                        title="Quitar foto"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[#c2c9c2] cursor-pointer">
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => setSelected(e.target.checked)}
              className="h-4 w-4 accent-[#B9FA58] cursor-pointer"
            />
            Seleccionar para la próxima preparación asistida
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#252925] px-6 py-3.5">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? 'Guardando...' : editingListing ? 'Guardar cambios' : 'Guardar anuncio'}
          </Button>
        </div>
      </form>
    </div>
  );
}
