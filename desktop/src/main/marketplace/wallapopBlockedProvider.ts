import type { ListingSnapshot } from '@shared/schemas';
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

const BLOCKED_REASON =
  'No existe integración oficial ni autorización API para cuentas gratuitas de Wallapop. Wallapop Connect exige suscripción comercial PRO y alta como integrador aprobado.';

function failUnauthorized<T>(operation: string): ProviderResult<T> {
  return {
    ok: false,
    code: 'UNAUTHORIZED',
    message: `Operación "${operation}" bloqueada: ${BLOCKED_REASON}`,
  };
}

/**
 * Fail-closed real-marketplace placeholder for free Wallapop accounts.
 * Never performs network requests, browser automation, or credential access.
 */
export class WallapopBlockedProvider implements MarketplaceProvider {
  readonly id = 'wallapop-free';
  readonly displayName = 'Wallapop (cuenta gratuita)';
  readonly mode = 'real' as const;
  readonly isSimulated = false;

  async getConnectionStatus(): Promise<ProviderResult<ProviderConnectionStatus>> {
    return {
      ok: true,
      data: {
        providerId: this.id,
        displayName: this.displayName,
        mode: this.mode,
        isSimulated: this.isSimulated,
        connected: false,
        authorized: false,
        accountTierNote: BLOCKED_REASON,
      },
    };
  }

  async getCapabilities(): Promise<ProviderResult<ProviderCapabilities>> {
    return {
      ok: true,
      data: {
        connectionStatus: { supported: true, authorized: true },
        capabilityDiscovery: { supported: true, authorized: true },
        retrieveListings: { supported: false, authorized: false, reason: BLOCKED_REASON },
        validateSnapshot: { supported: false, authorized: false, reason: BLOCKED_REASON },
        retrievePhotos: { supported: false, authorized: false, reason: BLOCKED_REASON },
        publishListing: { supported: false, authorized: false, reason: BLOCKED_REASON },
        deleteListing: { supported: false, authorized: false, reason: BLOCKED_REASON },
        verifyPublication: { supported: false, authorized: false, reason: BLOCKED_REASON },
      },
    };
  }

  async retrieveListings(): Promise<ProviderResult<RemoteListingSummary[]>> {
    return failUnauthorized('retrieveListings');
  }

  async validateSnapshot(_snapshot: ListingSnapshot): Promise<ProviderResult<{ valid: true }>> {
    return failUnauthorized('validateSnapshot');
  }

  async retrievePhotos(_id: string): Promise<ProviderResult<RetrievedPhotoAsset[]>> {
    return failUnauthorized('retrievePhotos');
  }

  async publishListing(
    _snapshot: ListingSnapshot,
    _idempotencyKey: string,
  ): Promise<ProviderResult<PublishedListingResult>> {
    return failUnauthorized('publishListing');
  }

  async deleteListing(_id: string): Promise<ProviderResult<{ deleted: true }>> {
    return failUnauthorized('deleteListing');
  }

  async verifyPublication(
    _id: string,
    _snapshot: ListingSnapshot,
  ): Promise<ProviderResult<PublicationVerificationResult>> {
    return failUnauthorized('verifyPublication');
  }
}
