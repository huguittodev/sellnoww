import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
} from '../marketplace/contract';
import type { PhotoService } from '../services/photoService';
import type { BrowserAutomationService } from './browserService';

function assertLoopbackUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('FixtureBrowserProvider solo acepta un servidor local de pruebas (127.0.0.1).');
  }
  return parsed.origin;
}

/**
 * Real Playwright-driven provider targeting ONLY the isolated loopback test
 * fixture (`127.0.0.1`). Validates genuine browser automation end-to-end
 * without interacting with any real third-party marketplace.
 */
export class FixtureBrowserProvider implements MarketplaceProvider {
  readonly id = 'browser-fixture-local';
  readonly displayName = 'Fixture local (Playwright)';
  readonly mode = 'simulated' as const;
  readonly isSimulated = true;

  private readonly baseUrl: string;
  private readonly browser: BrowserAutomationService;
  private readonly photoService: PhotoService;

  constructor(deps: {
    baseUrl: string;
    browser: BrowserAutomationService;
    photoService: PhotoService;
  }) {
    this.baseUrl = assertLoopbackUrl(deps.baseUrl);
    this.browser = deps.browser;
    this.photoService = deps.photoService;
  }

  async getConnectionStatus(): Promise<ProviderResult<ProviderConnectionStatus>> {
    try {
      await this.browser.launch();
      const page = await this.browser.navigate(`${this.baseUrl}/login`);
      const statusAttr = await page.locator('[data-testid="auth-status"]').getAttribute('data-status');
      const authenticated = statusAttr === 'authenticated';
      return {
        ok: true,
        data: {
          providerId: this.id,
          displayName: this.displayName,
          mode: this.mode,
          isSimulated: true,
          connected: authenticated,
          authorized: authenticated,
          accountTierNote: 'Fixture local controlada (127.0.0.1). Nunca accede a Wallapop.',
        },
      };
    } catch (err) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        message: err instanceof Error ? err.message : 'Error comprobando sesión del fixture.',
      };
    }
  }

  async getCapabilities(): Promise<ProviderResult<ProviderCapabilities>> {
    const okCap = { supported: true, authorized: true };
    return {
      ok: true,
      data: {
        connectionStatus: okCap,
        capabilityDiscovery: okCap,
        retrieveListings: okCap,
        validateSnapshot: okCap,
        retrievePhotos: okCap,
        publishListing: okCap,
        deleteListing: okCap,
        verifyPublication: okCap,
      },
    };
  }

  async retrieveListings(): Promise<ProviderResult<RemoteListingSummary[]>> {
    try {
      const page = await this.browser.navigate(`${this.baseUrl}/listings`);
      const authStatus = await page.locator('[data-testid="auth-status"]').getAttribute('data-status');
      if (authStatus !== 'authenticated') {
        return {
          ok: false,
          code: 'UNAUTHORIZED',
          message: 'La sesión del fixture de pruebas no está iniciada.',
        };
      }

      const items = await page.locator('[data-testid="listing-card"]').evaluateAll((cards) =>
        cards.map((card) => {
          const id = card.getAttribute('data-listing-id') ?? '';
          const link = card.querySelector('[data-testid="listing-link"]') as HTMLAnchorElement | null;
          const priceEl = card.querySelector('[data-testid="listing-price"]');
          return {
            marketplaceListingId: id,
            title: link?.textContent?.trim() ?? '',
            priceMinor: Number(priceEl?.getAttribute('data-price-minor') ?? '0'),
            currency: 'EUR' as const,
            originalUrl: link?.href ?? '',
          };
        }),
      );
      return { ok: true, data: items };
    } catch (err) {
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        message: err instanceof Error ? err.message : 'Error descubriendo anuncios en el fixture.',
      };
    }
  }

  async retrieveDetailedListing(marketplaceListingId: string): Promise<
    ProviderResult<{
      marketplaceListingId: string;
      originalUrl: string;
      title: string;
      description: string;
      priceMinor: number;
      currency: 'EUR';
      category: string;
      condition: ListingSnapshot['condition'];
      attributes: Record<string, string>;
      tempPhotoPaths: string[];
      tempDir: string;
    }>
  > {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-fx-dl-'));
    try {
      const detailUrl = `${this.baseUrl}/listings/${encodeURIComponent(marketplaceListingId)}`;
      const page = await this.browser.navigate(detailUrl);

      const title = (await page.locator('[data-testid="detail-title"]').textContent())?.trim() ?? '';
      const description =
        (await page.locator('[data-testid="detail-description"]').textContent())?.trim() ?? '';
      const priceMinor = Number(
        (await page.locator('[data-testid="detail-price"]').getAttribute('data-price-minor')) ?? '0',
      );
      const category =
        (await page.locator('[data-testid="detail-category"]').textContent())?.trim() ?? '';
      const condition = ((await page.locator('[data-testid="detail-condition"]').textContent())?.trim() ||
        'buen_estado') as ListingSnapshot['condition'];

      const attrEntries = await page
        .locator('[data-testid="listing-attr"]')
        .evaluateAll((els) =>
          els.map((el) => [
            el.getAttribute('data-attr-key') ?? '',
            el.getAttribute('data-attr-value') ?? '',
          ] as const),
        );
      const attributes = Object.fromEntries(attrEntries.filter(([k]) => Boolean(k)));

      const imgSrcs = await page
        .locator('[data-testid="listing-photo"]')
        .evaluateAll((imgs) =>
          imgs.map((img) => ({
            src: (img as HTMLImageElement).src,
            order: Number(img.getAttribute('data-order') ?? '0'),
            expectedSha: img.getAttribute('data-sha256') ?? '',
          })),
        );
      imgSrcs.sort((a, b) => a.order - b.order);

      const tempPhotoPaths: string[] = [];
      for (let i = 0; i < imgSrcs.length; i++) {
        const res = await fetch(imgSrcs[i].src);
        if (!res.ok) {
          throw new Error(`No se pudo descargar la foto #${i + 1} del fixture.`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
        if (imgSrcs[i].expectedSha && actualSha !== imgSrcs[i].expectedSha) {
          throw new Error(`La suma SHA-256 de la foto #${i + 1} no coincide.`);
        }
        const outPath = path.join(tempDir, `photo-${i}.png`);
        await fs.writeFile(outPath, buf);
        tempPhotoPaths.push(outPath);
      }

      return {
        ok: true,
        data: {
          marketplaceListingId,
          originalUrl: detailUrl,
          title,
          description,
          priceMinor,
          currency: 'EUR',
          category,
          condition,
          attributes,
          tempPhotoPaths,
          tempDir,
        },
      };
    } catch (err) {
      await fs.rm(tempDir, { recursive: true, force: true });
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        message: err instanceof Error ? err.message : 'Error leyendo detalle del fixture.',
      };
    }
  }

  async validateSnapshot(snapshot: ListingSnapshot): Promise<ProviderResult<{ valid: true }>> {
    if (!snapshot.title.trim() || !snapshot.description.trim() || !snapshot.category.trim()) {
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        message: 'La instantánea debe incluir título, descripción y categoría.',
      };
    }
    if (snapshot.priceMinor <= 0) {
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        message: 'El precio debe ser superior a 0 EUR.',
      };
    }
    return { ok: true, data: { valid: true } };
  }

  async retrievePhotos(marketplaceListingId: string): Promise<ProviderResult<RetrievedPhotoAsset[]>> {
    const detail = await this.retrieveDetailedListing(marketplaceListingId);
    if (!detail.ok) return detail;
    try {
      const assets: RetrievedPhotoAsset[] = [];
      for (let i = 0; i < detail.data.tempPhotoPaths.length; i++) {
        const buf = await fs.readFile(detail.data.tempPhotoPaths[i]);
        assets.push({
          photoId: `${marketplaceListingId}_p${i}`,
          mimeType: 'image/png',
          byteSize: buf.byteLength,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        });
      }
      return { ok: true, data: assets };
    } finally {
      await fs.rm(detail.data.tempDir, { recursive: true, force: true });
    }
  }

  async publishListing(
    snapshot: ListingSnapshot,
    _idempotencyKey: string,
  ): Promise<ProviderResult<PublishedListingResult>> {
    try {
      const page = await this.browser.navigate(`${this.baseUrl}/publish`);
      await page.locator('input[name="title"]').fill(snapshot.title);
      await page.locator('textarea[name="description"]').fill(snapshot.description);
      await page.locator('input[name="price"]').fill((snapshot.priceMinor / 100).toFixed(2));
      await page.locator('input[name="currency"]').fill(snapshot.currency);
      await page.locator('input[name="category"]').fill(snapshot.category);
      await page.locator('select[name="condition"]').selectOption(snapshot.condition);
      await page.locator('textarea[name="attributes"]').fill(JSON.stringify(snapshot.attributes));

      if (snapshot.photos.length > 0) {
        const photoPaths = snapshot.photos.map((p) =>
          path.join(this.photoService.getPhotosDir(), p.relativePath),
        );
        await page.locator('input[type="file"][name="photos"]').setInputFiles(photoPaths);
      }

      const [response] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith('/publish') && res.request().method() === 'POST'),
        page.locator('[data-testid="submit-publish-btn"]').click(),
      ]);

      if (response.status() === 504 || response.status() === 408) {
        return {
          ok: false,
          code: 'AMBIGUOUS_PUBLISH_RESULT',
          ambiguous: true,
          message: `Respuesta HTTP ${response.status()} ambigua al publicar. Se detiene para revisión manual.`,
        };
      }
      if (response.status() === 400) {
        const formErr = (await page.locator('[data-testid="form-error"]').textContent())?.trim();
        return {
          ok: false,
          code: 'VALIDATION_FAILED',
          message: formErr || 'El formulario rechazó los datos del anuncio.',
        };
      }
      if (!response.ok()) {
        return {
          ok: false,
          code: 'PUBLISH_FAILED',
          message: `El fixture devolvió HTTP ${response.status()} al publicar.`,
        };
      }

      const newId = (await page.locator('[data-testid="published-id"]').textContent())?.trim() ?? '';
      if (!newId) {
        return {
          ok: false,
          code: 'AMBIGUOUS_PUBLISH_RESULT',
          ambiguous: true,
          message: 'No se recibió identificador de publicación en la confirmación.',
        };
      }

      return {
        ok: true,
        data: {
          marketplaceListingId: newId,
          publishedUrl: `${this.baseUrl}/listings/${newId}`,
          publishedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Fallo desconocido al publicar.';
      const looksAmbiguous =
        /timeout|closed|target page|crash|disconnected/i.test(msg) &&
        !/cancelada/i.test(msg);
      return {
        ok: false,
        code: looksAmbiguous ? 'AMBIGUOUS_PUBLISH_RESULT' : 'PUBLISH_FAILED',
        ...(looksAmbiguous ? { ambiguous: true } : {}),
        message: msg,
      };
    }
  }

  async deleteListing(marketplaceListingId: string): Promise<ProviderResult<{ deleted: true }>> {
    try {
      const page = await this.browser.navigate(
        `${this.baseUrl}/listings/${encodeURIComponent(marketplaceListingId)}`,
      );
      await page.locator('[data-testid="delete-listing-btn"]').click();
      await page.locator('[data-testid="confirm-delete-btn"]').waitFor({ state: 'visible' });

      const [response] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/delete') && res.request().method() === 'POST'),
        page.locator('[data-testid="confirm-delete-btn"]').click(),
      ]);

      if (!response.ok()) {
        return {
          ok: false,
          code: 'DELETE_FAILED',
          message: `Error HTTP ${response.status()} al eliminar ${marketplaceListingId}.`,
        };
      }

      const confirmedId = await page
        .locator('[data-testid="delete-confirmed"]')
        .getAttribute('data-deleted-id');
      if (confirmedId !== marketplaceListingId) {
        return {
          ok: false,
          code: 'DELETE_FAILED',
          message: 'La confirmación de eliminación no coincide con el anuncio solicitado.',
        };
      }
      return { ok: true, data: { deleted: true } };
    } catch (err) {
      return {
        ok: false,
        code: 'DELETE_FAILED',
        message: err instanceof Error ? err.message : 'Error eliminando anuncio en fixture.',
      };
    }
  }

  async verifyPublication(
    marketplaceListingId: string,
    snapshot: ListingSnapshot,
  ): Promise<ProviderResult<PublicationVerificationResult>> {
    try {
      const page = await this.browser.navigate(
        `${this.baseUrl}/listings/${encodeURIComponent(marketplaceListingId)}`,
      );
      const notFoundCount = await page.locator('[data-testid="not-found"]').count();
      if (notFoundCount > 0) {
        return {
          ok: false,
          code: 'VERIFICATION_FAILED',
          message: 'El anuncio publicado no aparece disponible al verificar.',
        };
      }

      const actualTitle = (await page.locator('[data-testid="detail-title"]').textContent())?.trim();
      const actualPrice = Number(
        (await page.locator('[data-testid="detail-price"]').getAttribute('data-price-minor')) ?? '0',
      );
      const actualShas = await page
        .locator('[data-testid="listing-photo"]')
        .evaluateAll((imgs) => imgs.map((img) => img.getAttribute('data-sha256') ?? ''));

      const expectedShas = snapshot.photos.map((p) => p.sha256);
      const photosMatch =
        actualShas.length === expectedShas.length &&
        actualShas.every((sha, idx) => sha === expectedShas[idx]);

      if (actualTitle !== snapshot.title || actualPrice !== snapshot.priceMinor || !photosMatch) {
        return {
          ok: false,
          code: 'VERIFICATION_FAILED',
          message: `Discrepancia en verificación (título=${actualTitle === snapshot.title}, precio=${actualPrice === snapshot.priceMinor}, fotos=${photosMatch}).`,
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
    } catch (err) {
      return {
        ok: false,
        code: 'VERIFICATION_FAILED',
        message: err instanceof Error ? err.message : 'Error verificando publicación.',
      };
    }
  }
}
