import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
  Info,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  CONDITION_LABELS,
  formatMinorUnitsEur,
  type Listing,
} from '@shared/schemas';
import { Badge } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { getManagedPhotoUrl } from '@/lib/utils';

interface AssistedPrepModalProps {
  open: boolean;
  listings: Listing[];
  onClose: () => void;
  onCompleted: (listingId: string) => Promise<void>;
  onOpenWallapop: (url?: string) => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

export function AssistedPrepModal({
  open,
  listings,
  onClose,
  onCompleted,
  onOpenWallapop,
  onNotify,
}: AssistedPrepModalProps) {
  const [index, setIndex] = useState(0);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);

  if (!open || listings.length === 0) return null;

  const safeIndex = Math.min(index, listings.length - 1);
  const listing = listings[safeIndex];
  const sortedPhotos = [...listing.photos].sort((a, b) => a.order - b.order);
  const formattedPrice = formatMinorUnitsEur(listing.priceMinor);
  const copyPricePlain = (listing.priceMinor / 100).toFixed(2).replace('.', ',');

  const copyText = async (field: string, value: string, label: string) => {
    try {
      await window.sellnoww.clipboard.writeText(value);
      setCopiedField(field);
      onNotify(`${label} copiado al portapapeles.`, 'success');
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800);
    } catch {
      onNotify(`No se pudo copiar ${label.toLowerCase()}.`, 'error');
    }
  };

  const handleOpenFolder = async () => {
    try {
      await window.sellnoww.listings.openPhotoFolder(listing.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No se pudo abrir la carpeta de fotos.', 'error');
    }
  };

  const handleComplete = async () => {
    setCompleting(true);
    try {
      await onCompleted(listing.id);
      if (safeIndex < listings.length - 1) {
        setIndex(safeIndex + 1);
      } else {
        onClose();
      }
    } finally {
      setCompleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#2b302b] bg-[#161816] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#252925] px-6 py-4">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-[#f3f5f3]">Preparación asistida</h2>
                <Badge variant="warning">Manual en Wallapop</Badge>
              </div>
              <p className="mt-0.5 text-xs text-[#737b73]">
                Anuncio {safeIndex + 1} de {listings.length} seleccionado(s)
              </p>
            </div>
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

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/20 bg-amber-500/8 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200/90">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              Este flujo <strong>no</strong> elimina ni publica anuncios automáticamente. Revisa, copia los datos y publica manualmente en Wallapop desde tu navegador.
            </span>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-[#252925] bg-[#121412] p-4">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#737b73]">
                  Título
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText('title', listing.title, 'Título')}
                >
                  {copiedField === 'title' ? (
                    <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copiar título
                </Button>
              </div>
              <p className="text-sm font-medium text-[#f3f5f3]">{listing.title}</p>

              <div className="mt-4 flex items-center justify-between border-t border-[#202420] pt-3">
                <div>
                  <span className="block text-[11px] uppercase tracking-wider text-[#737b73]">
                    Precio
                  </span>
                  <span className="text-lg font-semibold text-[#B9FA58] tabular-nums">
                    {formattedPrice}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText('price', copyPricePlain, 'Precio')}
                >
                  {copiedField === 'price' ? (
                    <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copiar precio
                </Button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 border-t border-[#202420] pt-3">
                <Badge>{listing.category}</Badge>
                <Badge>{CONDITION_LABELS[listing.condition]}</Badge>
                {listing.attributes.marca && <Badge>{listing.attributes.marca}</Badge>}
              </div>
            </div>

            <div className="flex flex-col rounded-lg border border-[#252925] bg-[#121412] p-4">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[11px] font-medium uppercase tracking-wider text-[#737b73]">
                  Descripción
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!listing.description}
                  onClick={() => void copyText('desc', listing.description, 'Descripción')}
                >
                  {copiedField === 'desc' ? (
                    <Check className="h-3.5 w-3.5 text-[#B9FA58]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  Copiar descripción
                </Button>
              </div>
              <p className="max-h-44 flex-1 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[#c2c9c2]">
                {listing.description || 'Sin descripción guardada.'}
              </p>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-[#b4bcb4]">
                Fotografías guardadas ({sortedPhotos.length})
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void handleOpenFolder()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  Abrir carpeta de fotos
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void onOpenWallapop(listing.originalUrl || undefined)}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir Wallapop
                </Button>
              </div>
            </div>

            {sortedPhotos.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[#2a2f2a] bg-[#121412] py-5 text-center text-xs text-[#737b73]">
                Este anuncio no tiene fotografías locales guardadas.
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                {sortedPhotos.map((photo, idx) => (
                  <div key={photo.id} className="relative overflow-hidden rounded-lg border border-[#2a2f2a]">
                    <img
                      src={getManagedPhotoUrl(photo.relativePath)}
                      alt={photo.originalName}
                      className="h-20 w-full object-cover"
                    />
                    <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] text-[#f3f5f3]">
                      {idx + 1}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#252925] px-6 py-3.5">
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={safeIndex === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              Anterior
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={safeIndex >= listings.length - 1}
              onClick={() => setIndex((i) => Math.min(listings.length - 1, i + 1))}
            >
              Siguiente
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <Button
            variant="primary"
            disabled={completing}
            onClick={() => void handleComplete()}
          >
            <CheckCircle2 className="h-4 w-4" />
            {completing
              ? 'Guardando...'
              : safeIndex < listings.length - 1
                ? 'Marcar completada y siguiente'
                : 'Marcar preparación completada'}
          </Button>
        </div>
      </div>
    </div>
  );
}
