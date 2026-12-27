import crypto from 'node:crypto';
import type { ListingSnapshot, MarketplaceCapabilityKey } from '@shared/schemas';
import type {
  MarketplaceProvider,
  ProviderCapabilities,
  ProviderConnectionStatus,
  ProviderResult,
  PublishedListingResult,
  PublicationVerificationResult,
  RemoteListingSummary,
  RetrievedPhotoAsset,
} from './contract';

export interface SimulatedFaultConfig {
  failPublish?: boolean;
  ambiguousPublish?: boolean;
  failDelete?: boolean;
  failVerify?: boolean;
  unsupportedCapabilities?: MarketplaceCapabilityKey[];
  publishDelayMs?: number;
}

interface StoredSimulatedListing {
  id: string;
  snapshot: ListingSnapshot;
  deleted: boolean;
  publishedAt: string;
}

/**
 * Deterministic in-memory simulated marketplace used strictly to validate
 * Sellnoww's local republication engine without touching any real marketplace.
 */
export class SimulatedMarketplaceProvider implements MarketplaceProvider {
  readonly id = 'simulated-local';
  readonly displayName = 'Entorno simulado local';
  readonly mode = 'simulated' as const;
  readonly isSimulated = true;

  private readonly listings = new Map<string, StoredSimulatedListing>();
  private readonly publishedByKey = new Map<string, PublishedListingResult>();
  private faults: SimulatedFaultConfig;
  public publishCallCount = 0;
  public deleteCallCount = 0;
  public verifyCallCount = 0;

  constructor(faults: SimulatedFaultConfig = {}) {
    this.faults = { ...faults };
  }

  setFaults(faults: SimulatedFaultConfig): void {
    this.faults = { ...faults };
  }

  getDeletedIds(): string[] {
    return [...this.listings.values()].filter((l) => l.deleted).map((l) => l.id);
  }

  seedListing(id: string, snapshot: ListingSnapshot): void {
    this.listings.set(id, {
      id,
      snapshot,
      deleted: false,
      publishedAt: new Date().toISOString(),
    });
  }

  private isSupported(key: MarketplaceCapabilityKey): boolean {
    return !(this.faults.unsupportedCapabilities ?? []).includes(key);
  }

  async getConnectionStatus(): Promise<ProviderResult<ProviderConnectionStatus>> {
    return {
      ok: true,
      data: {
        providerId: this.id,
        displayName: this.displayName,
        mode: this.mode,
        isSimulated: true,
        connected: true,
        authorized: true,
        accountTierNote: 'Simulación local aislada. Nunca accede ni publica en Wallapop.',
      },
    };
  }

  async getCapabilities(): Promise<ProviderResult<ProviderCapabilities>> {
    const cap = (key: MarketplaceCapabilityKey) =>
      this.isSupported(key)
        ? { supported: true, authorized: true }
        : {
            supported: false,
            authorized: false,
            reason: `Capacidad "${key}" deshabilitada en este proveedor simulado.`,
          };

    return {
      ok: true,
      data: {
        connectionStatus: { supported: true, authorized: true },
        capabilityDiscovery: { supported: true, authorized: true },
        retrieveListings: cap('retrieveListings'),
        validateSnapshot: cap('validateSnapshot'),
        retrievePhotos: cap('retrievePhotos'),
        publishListing: cap('publishListing'),
        deleteListing: cap('deleteListing'),
        verifyPublication: cap('verifyPublication'),
      },
    };
  }

  async retrieveListings(): Promise<ProviderResult<RemoteListingSummary[]>> {
    if (!this.isSupported('retrieveListings')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La recuperación de anuncios no está soportada.',
      };
    }
    const items = [...this.listings.values()]
      .filter((l) => !l.deleted)
      .map((l) => ({
        marketplaceListingId: l.id,
        title: l.snapshot.title,
        priceMinor: l.snapshot.priceMinor,
        currency: 'EUR' as const,
        originalUrl: l.snapshot.originalUrl,
      }));
    return { ok: true, data: items };
  }

  async validateSnapshot(snapshot: ListingSnapshot): Promise<ProviderResult<{ valid: true }>> {
    if (!this.isSupported('validateSnapshot')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La validación de instantánea no está soportada.',
      };
    }
    if (!snapshot.title.trim() || snapshot.priceMinor <= 0) {
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        message: 'La instantánea simulada requiere título y precio mayor que cero.',
      };
    }
    return { ok: true, data: { valid: true } };
  }

  async retrievePhotos(marketplaceListingId: string): Promise<ProviderResult<RetrievedPhotoAsset[]>> {
    if (!this.isSupported('retrievePhotos')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La recuperación de fotografías no está soportada.',
      };
    }
    const entry = this.listings.get(marketplaceListingId);
    if (!entry || entry.deleted) {
      return { ok: false, code: 'NOT_FOUND', message: 'Anuncio simulado no encontrado.' };
    }
    return {
      ok: true,
      data: entry.snapshot.photos.map((p) => ({
        photoId: p.id,
        mimeType: p.mimeType,
        byteSize: p.byteSize,
        sha256: p.sha256,
      })),
    };
  }

  async publishListing(
    snapshot: ListingSnapshot,
    idempotencyKey: string,
  ): Promise<ProviderResult<PublishedListingResult>> {
    if (!this.isSupported('publishListing')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La publicación no está soportada por este proveedor.',
      };
    }
    this.publishCallCount += 1;
    if (this.faults.publishDelayMs && this.faults.publishDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.faults.publishDelayMs));
    }
    if (this.faults.ambiguousPublish) {
      return {
        ok: false,
        code: 'AMBIGUOUS_PUBLISH_RESULT',
        ambiguous: true,
        message: 'Respuesta ambigua del proveedor simulado tras enviar la publicación. Se detiene para revisión manual.',
      };
    }
    if (this.faults.failPublish) {
      return {
        ok: false,
        code: 'PUBLISH_FAILED',
        message: 'El proveedor simulado rechazó la publicación.',
      };
    }

    const existing = this.publishedByKey.get(idempotencyKey);
    if (existing) {
      return { ok: true, data: existing };
    }

    const newId = `sim_${crypto.randomBytes(6).toString('hex')}`;
    const publishedAt = new Date().toISOString();
    const result: PublishedListingResult = {
      marketplaceListingId: newId,
      publishedUrl: `https://es.wallapop.com/item/simulated-${newId}`,
      publishedAt,
    };
    this.listings.set(newId, { id: newId, snapshot, deleted: false, publishedAt });
    this.publishedByKey.set(idempotencyKey, result);
    return { ok: true, data: result };
  }

  async deleteListing(marketplaceListingId: string): Promise<ProviderResult<{ deleted: true }>> {
    if (!this.isSupported('deleteListing')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La eliminación no está soportada por este proveedor.',
      };
    }
    this.deleteCallCount += 1;
    if (this.faults.failDelete) {
      return {
        ok: false,
        code: 'DELETE_FAILED',
        message: 'No se pudo eliminar el anuncio anterior en el proveedor simulado.',
      };
    }
    const existing = this.listings.get(marketplaceListingId);
    if (existing) {
      existing.deleted = true;
    }
    return { ok: true, data: { deleted: true } };
  }

  async verifyPublication(
    marketplaceListingId: string,
    snapshot: ListingSnapshot,
  ): Promise<ProviderResult<PublicationVerificationResult>> {
    if (!this.isSupported('verifyPublication')) {
      return {
        ok: false,
        code: 'UNSUPPORTED_CAPABILITY',
        message: 'La verificación de publicación no está soportada.',
      };
    }
    this.verifyCallCount += 1;
    if (this.faults.failVerify) {
      return {
        ok: false,
        code: 'VERIFICATION_FAILED',
        message: 'No se pudo verificar el anuncio publicado en el proveedor simulado.',
      };
    }
    const entry = this.listings.get(marketplaceListingId);
    if (!entry || entry.deleted || entry.snapshot.title !== snapshot.title) {
      return {
        ok: false,
        code: 'VERIFICATION_FAILED',
        message: 'Los datos verificados no coinciden con la instantánea original.',
      };
    }
    return {
      ok: true,
      data: {
        marketplaceListingId,
        verified: true,
        verifiedAt: new Date().toISOString(),
      },
    };
  }
}
