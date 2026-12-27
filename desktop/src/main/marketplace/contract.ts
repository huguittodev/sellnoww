import type { ListingSnapshot, MarketplaceCapabilityKey } from '@shared/schemas';
import type { MarketplaceCapabilityStatus } from '@shared/types';

export type MarketplaceErrorCode =
  | 'UNAUTHORIZED'
  | 'UNSUPPORTED_CAPABILITY'
  | 'VALIDATION_FAILED'
  | 'PHOTO_INTEGRITY_ERROR'
  | 'PUBLISH_FAILED'
  | 'AMBIGUOUS_PUBLISH_RESULT'
  | 'DELETE_FAILED'
  | 'VERIFICATION_FAILED'
  | 'CONCURRENT_EXECUTION'
  | 'DUPLICATE_EXECUTION'
  | 'INTERRUPTED_EXECUTION'
  | 'NOT_FOUND';

export type ProviderResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: MarketplaceErrorCode;
      message: string;
      ambiguous?: boolean;
    };

export interface ProviderConnectionStatus {
  providerId: string;
  displayName: string;
  mode: 'simulated' | 'real';
  isSimulated: boolean;
  connected: boolean;
  authorized: boolean;
  accountTierNote: string;
}

export interface RemoteListingSummary {
  marketplaceListingId: string;
  title: string;
  priceMinor: number;
  currency: 'EUR';
  originalUrl: string;
}

export interface RetrievedPhotoAsset {
  photoId: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  byteSize: number;
  sha256: string;
}

export interface PublishedListingResult {
  marketplaceListingId: string;
  publishedUrl: string;
  publishedAt: string;
}

export interface PublicationVerificationResult {
  marketplaceListingId: string;
  verified: boolean;
  verifiedAt: string;
  reason?: string;
}

export type ProviderCapabilities = Record<MarketplaceCapabilityKey, MarketplaceCapabilityStatus>;

/**
 * Minimal typed boundary separating Sellnoww's local engine from any future
 * authorized marketplace provider. Unsupported or unauthorized operations must
 * always return explicit failure results without side effects.
 */
export interface MarketplaceProvider {
  readonly id: string;
  readonly displayName: string;
  readonly mode: 'simulated' | 'real';
  readonly isSimulated: boolean;

  getConnectionStatus(): Promise<ProviderResult<ProviderConnectionStatus>>;
  getCapabilities(): Promise<ProviderResult<ProviderCapabilities>>;
  retrieveListings(): Promise<ProviderResult<RemoteListingSummary[]>>;
  validateSnapshot(snapshot: ListingSnapshot): Promise<ProviderResult<{ valid: true }>>;
  retrievePhotos(marketplaceListingId: string): Promise<ProviderResult<RetrievedPhotoAsset[]>>;
  publishListing(
    snapshot: ListingSnapshot,
    idempotencyKey: string,
  ): Promise<ProviderResult<PublishedListingResult>>;
  deleteListing(marketplaceListingId: string): Promise<ProviderResult<{ deleted: true }>>;
  verifyPublication(
    marketplaceListingId: string,
    snapshot: ListingSnapshot,
  ): Promise<ProviderResult<PublicationVerificationResult>>;
}
