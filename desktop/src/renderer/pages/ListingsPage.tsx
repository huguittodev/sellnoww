import {
  CheckSquare,
  ClipboardList,
  Image as ImageIcon,
  Pencil,
  Plus,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CONDITION_LABELS, formatMinorUnitsEur, type Listing } from '@shared/schemas';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Badge, Card, Input } from '@/components/ui/primitives';
import { getManagedPhotoUrl } from '@/lib/utils';

interface ListingsPageProps {
  listings: Listing[];
  onNewListing: () => void;
  onEditListing: (listing: Listing) => void;
  onToggleSelected: (id: string, selected: boolean) => Promise<void>;
  onSetAllSelected: (selected: boolean) => Promise<void>;
  onDeleteLocal: (id: string) => Promise<void>;
  onStartPrep: () => void;
}

export function ListingsPage({
  listings,
  onNewListing,
  onEditListing,
  onToggleSelected,
  onSetAllSelected,
  onDeleteLocal,
  onStartPrep,
}: ListingsPageProps) {
  const [query, setQuery] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Listing | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return listings;
    return listings.filter(
      (l) =>
        l.title.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.category.toLowerCase().includes(q),
    );
  }, [listings, query]);

  const selectedCount = listings.filter((l) => l.selected).length;
  const allSelected = listings.length > 0 && selectedCount === listings.length;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f3]">Anuncios</h1>
          <p className="mt-1 text-sm text-[#8a928a]">
            Copias locales de tus anuncios y fotografías. Eliminar aquí nunca borra nada en Wallapop.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {selectedCount > 0 && (
            <Button variant="secondary" onClick={onStartPrep}>
              <ClipboardList className="h-4 w-4 text-[#B9FA58]" />
              Preparar ({selectedCount})
            </Button>
          )}
          <Button variant="primary" onClick={onNewListing}>
            <Plus className="h-4 w-4" />
            Nuevo anuncio
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#697069]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por título, categoría o texto..."
            className="pl-9"
          />
        </div>

        {listings.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void onSetAllSelected(!allSelected)}
          >
            {allSelected ? (
              <>
                <CheckSquare className="h-4 w-4 text-[#B9FA58]" />
                Deseleccionar todos
              </>
            ) : (
              <>
                <Square className="h-4 w-4" />
                Seleccionar todos
              </>
            )}
          </Button>
        )}
      </div>

      {listings.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <ImageIcon className="h-8 w-8 text-[#4e554e]" />
          <h2 className="mt-3 text-base font-medium text-[#f3f5f3]">Tu catálogo local está vacío</h2>
          <p className="mt-1 max-w-md text-sm text-[#737b73]">
            Crea tu primer registro local con título, precio, descripción y fotografías guardadas para tenerlo siempre disponible.
          </p>
          <Button variant="primary" className="mt-5" onClick={onNewListing}>
            <Plus className="h-4 w-4" />
            Añadir primer anuncio
          </Button>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="px-6 py-12 text-center text-sm text-[#8a928a]">
          No hay anuncios que coincidan con «{query}».
        </Card>
      ) : (
        <Card className="divide-y divide-[#202420] overflow-hidden">
          {filtered.map((listing) => {
            const firstPhoto = [...listing.photos].sort((a, b) => a.order - b.order)[0];
            return (
              <div
                key={listing.id}
                className="flex flex-wrap items-center gap-4 px-4 py-3.5 transition-colors hover:bg-[#1a1d1a]/60"
              >
                <button
                  type="button"
                  onClick={() => void onToggleSelected(listing.id, !listing.selected)}
                  className="shrink-0 text-[#737b73] hover:text-[#B9FA58] cursor-pointer"
                  aria-label={listing.selected ? 'Deseleccionar anuncio' : 'Seleccionar anuncio'}
                >
                  {listing.selected ? (
                    <CheckSquare className="h-4.5 w-4.5 text-[#B9FA58]" />
                  ) : (
                    <Square className="h-4.5 w-4.5" />
                  )}
                </button>

                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#252925] bg-[#121412]">
                  {firstPhoto ? (
                    <img
                      src={getManagedPhotoUrl(firstPhoto.relativePath)}
                      alt={listing.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#4e554e]">
                      <ImageIcon className="h-5 w-5" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-[#f3f5f3]">{listing.title}</p>
                    {listing.selected && <Badge variant="accent">Seleccionado</Badge>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-[#8a928a]">
                    {listing.category} · {CONDITION_LABELS[listing.condition]} · {listing.photos.length} foto(s)
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-sm font-semibold text-[#f3f5f3] tabular-nums">
                    {formatMinorUnitsEur(listing.priceMinor)}
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onEditListing(listing)}
                    title="Editar anuncio local"
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="hover:bg-[#2a1717] hover:text-[#fca5a5]"
                    onClick={() => setDeleteTarget(listing)}
                    title="Eliminar registro local"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="¿Eliminar anuncio local?"
        description={
          deleteTarget
            ? `Se borrará «${deleteTarget.title}» y sus copias de fotografías guardadas en Sellnoww. El anuncio real en Wallapop (si existe) no se verá afectado.`
            : ''
        }
        confirmLabel="Eliminar local"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            void onDeleteLocal(deleteTarget.id);
          }
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
