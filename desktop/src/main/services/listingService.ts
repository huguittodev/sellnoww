import crypto from 'node:crypto';
import {
  SCHEMA_VERSION,
  createListingInputSchema,
  listingsStoreSchema,
  removePhotoInputSchema,
  reorderPhotosInputSchema,
  toggleSelectionInputSchema,
  updateListingInputSchema,
  type CreateListingInput,
  type Listing,
  type ListingsStore,
  type UpdateListingInput,
} from '@shared/schemas';
import type { PhotoActionResult, StorageRecoveryNotice } from '@shared/types';
import { VersionedJsonStore } from '../storage/jsonStore';
import type { LocalLogger } from './logger';
import type { PhotoService } from './photoService';

export class ListingService {
  private readonly store: VersionedJsonStore<ListingsStore>;
  private readonly photoService: PhotoService;
  private readonly logger: LocalLogger;

  constructor(
    filePath: string,
    photoService: PhotoService,
    logger: LocalLogger,
    onRecovery?: (notice: StorageRecoveryNotice, reason: string) => void,
  ) {
    this.photoService = photoService;
    this.logger = logger;
    this.store = new VersionedJsonStore<ListingsStore>({
      filePath,
      storeName: 'listings',
      schema: listingsStoreSchema,
      createDefault: () => ({
        schemaVersion: SCHEMA_VERSION,
        items: [],
        updatedAt: new Date().toISOString(),
      }),
      onRecovery,
    });
  }

  getStore(): VersionedJsonStore<ListingsStore> {
    return this.store;
  }

  async list(): Promise<Listing[]> {
    const data = await this.store.read();
    return [...data.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getById(id: string): Promise<Listing | null> {
    const data = await this.store.read();
    return data.items.find((item) => item.id === id) ?? null;
  }

  async create(rawInput: CreateListingInput): Promise<Listing> {
    const input = createListingInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const listing: Listing = {
      id: `lst_${crypto.randomUUID().replace(/-/g, '')}`,
      marketplaceListingId: input.marketplaceListingId ?? '',
      originalUrl: input.originalUrl ?? '',
      title: input.title,
      description: input.description ?? '',
      priceMinor: input.priceMinor,
      currency: 'EUR',
      category: input.category,
      condition: input.condition,
      attributes: input.attributes ?? {},
      photos: [],
      selected: input.selected ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.update((current) => ({
      ...current,
      items: [listing, ...current.items],
      updatedAt: now,
    }));
    this.logger.info('listings', `Anuncio local creado: ${listing.id}`);
    return listing;
  }

  async update(rawInput: UpdateListingInput): Promise<Listing> {
    const input = updateListingInputSchema.parse(rawInput);
    let updated: Listing | null = null;
    const now = new Date().toISOString();

    await this.store.update((current) => {
      const idx = current.items.findIndex((item) => item.id === input.id);
      if (idx === -1) {
        throw new Error('No se encontró el anuncio local.');
      }
      const prev = current.items[idx];
      const next: Listing = {
        ...prev,
        ...(input.marketplaceListingId !== undefined
          ? { marketplaceListingId: input.marketplaceListingId }
          : {}),
        ...(input.originalUrl !== undefined ? { originalUrl: input.originalUrl } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.priceMinor !== undefined ? { priceMinor: input.priceMinor } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.condition !== undefined ? { condition: input.condition } : {}),
        ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
        ...(input.selected !== undefined ? { selected: input.selected } : {}),
        updatedAt: now,
      };
      updated = next;
      const items = [...current.items];
      items[idx] = next;
      return { ...current, items, updatedAt: now };
    });

    if (!updated) {
      throw new Error('No se pudo actualizar el anuncio local.');
    }
    this.logger.info('listings', `Anuncio local actualizado: ${input.id}`);
    return updated;
  }

  async delete(id: string): Promise<{ deleted: boolean }> {
    let deleted = false;
    await this.store.update((current) => {
      const exists = current.items.some((item) => item.id === id);
      if (!exists) {
        return current;
      }
      deleted = true;
      return {
        ...current,
        items: current.items.filter((item) => item.id !== id),
        updatedAt: new Date().toISOString(),
      };
    });
    if (deleted) {
      await this.photoService.deleteListingFolder(id);
      this.logger.info('listings', `Anuncio local eliminado: ${id}`);
    }
    return { deleted };
  }

  async toggleSelected(id: string, selected: boolean): Promise<Listing> {
    const parsed = toggleSelectionInputSchema.parse({ id, selected });
    return this.update({ id: parsed.id, selected: parsed.selected });
  }

  async setAllSelected(selected: boolean): Promise<Listing[]> {
    const now = new Date().toISOString();
    const nextStore = await this.store.update((current) => ({
      ...current,
      items: current.items.map((item) => ({ ...item, selected, updatedAt: now })),
      updatedAt: now,
    }));
    return [...nextStore.items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async addPhotosFromPaths(listingId: string, sourcePaths: string[]): Promise<PhotoActionResult> {
    const existing = await this.getById(listingId);
    if (!existing) {
      throw new Error('No se encontró el anuncio local.');
    }
    const { photos: added, rejectedReasons } = await this.photoService.importPhotos(
      listingId,
      sourcePaths,
      existing.photos.length,
    );
    if (added.length === 0) {
      return { listing: existing, addedCount: 0, rejectedReasons };
    }
    let updatedListing: Listing = existing;
    const now = new Date().toISOString();
    await this.store.update((current) => {
      const idx = current.items.findIndex((item) => item.id === listingId);
      if (idx === -1) {
        throw new Error('No se encontró el anuncio local.');
      }
      const prev = current.items[idx];
      const merged = [...prev.photos, ...added].map((p, i) => ({ ...p, order: i }));
      updatedListing = { ...prev, photos: merged, updatedAt: now };
      const items = [...current.items];
      items[idx] = updatedListing;
      return { ...current, items, updatedAt: now };
    });
    this.logger.info('photos', `${added.length} foto(s) copiadas al anuncio ${listingId}`);
    return { listing: updatedListing, addedCount: added.length, rejectedReasons };
  }

  async reorderPhotos(listingId: string, orderedPhotoIds: string[]): Promise<Listing> {
    const parsed = reorderPhotosInputSchema.parse({ listingId, orderedPhotoIds });
    let updatedListing: Listing | null = null;
    const now = new Date().toISOString();

    await this.store.update((current) => {
      const idx = current.items.findIndex((item) => item.id === parsed.listingId);
      if (idx === -1) {
        throw new Error('No se encontró el anuncio local.');
      }
      const prev = current.items[idx];
      const byId = new Map(prev.photos.map((p) => [p.id, p]));
      const reordered = parsed.orderedPhotoIds
        .map((id) => byId.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      // Append any remaining photos omitted in input so nothing is dropped accidentally
      for (const p of prev.photos) {
        if (!parsed.orderedPhotoIds.includes(p.id)) {
          reordered.push(p);
        }
      }
      const normalized = reordered.map((p, i) => ({ ...p, order: i }));
      updatedListing = { ...prev, photos: normalized, updatedAt: now };
      const items = [...current.items];
      items[idx] = updatedListing;
      return { ...current, items, updatedAt: now };
    });

    if (!updatedListing) {
      throw new Error('No se pudo reordenar las fotografías.');
    }
    return updatedListing;
  }

  async removePhoto(listingId: string, photoId: string): Promise<Listing> {
    const parsed = removePhotoInputSchema.parse({ listingId, photoId });
    let removedRelativePath: string | null = null;
    let updatedListing: Listing | null = null;
    const now = new Date().toISOString();

    await this.store.update((current) => {
      const idx = current.items.findIndex((item) => item.id === parsed.listingId);
      if (idx === -1) {
        throw new Error('No se encontró el anuncio local.');
      }
      const prev = current.items[idx];
      const target = prev.photos.find((p) => p.id === parsed.photoId);
      if (!target) {
        updatedListing = prev;
        return current;
      }
      removedRelativePath = target.relativePath;
      const remaining = prev.photos
        .filter((p) => p.id !== parsed.photoId)
        .map((p, i) => ({ ...p, order: i }));
      updatedListing = { ...prev, photos: remaining, updatedAt: now };
      const items = [...current.items];
      items[idx] = updatedListing;
      return { ...current, items, updatedAt: now };
    });

    if (removedRelativePath) {
      await this.photoService.deleteManagedPhoto(removedRelativePath);
      this.logger.info('photos', `Foto eliminada del anuncio ${parsed.listingId}`);
    }
    if (!updatedListing) {
      throw new Error('No se pudo eliminar la fotografía.');
    }
    return updatedListing;
  }
}
