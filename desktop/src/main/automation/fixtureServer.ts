import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';

export interface FixturePhoto {
  id: string;
  filename: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  buffer: Buffer;
  sha256: string;
}

export interface FixtureListing {
  id: string;
  title: string;
  description: string;
  priceMinor: number;
  currency: 'EUR';
  category: string;
  condition: 'nuevo' | 'como_nuevo' | 'buen_estado' | 'aceptable' | 'para_piezas';
  attributes: Record<string, string>;
  photos: FixturePhoto[];
  deleted: boolean;
  publishedAt: string;
}

export interface FixtureFaults {
  loggedOut?: boolean;
  failPublish?: boolean;
  ambiguousPublish?: boolean;
  failDelete?: boolean;
  failVerify?: boolean;
  publishDelayMs?: number;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeSyntheticPng(r: number, g: number, b: number): Buffer {
  const w = 16;
  const h = 16;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    const rowStart = y * (1 + w * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < w; x++) {
      const i = rowStart + 1 + x * 4;
      const shade = (x + y) % 4 === 0 ? 25 : 0;
      raw[i] = Math.min(255, r + shade);
      raw[i + 1] = Math.min(255, g + shade);
      raw[i + 2] = Math.min(255, b + shade);
      raw[i + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makePhoto(id: string, filename: string, rgb: [number, number, number]): FixturePhoto {
  const buffer = makeSyntheticPng(rgb[0], rgb[1], rgb[2]);
  return {
    id,
    filename,
    mimeType: 'image/png',
    buffer,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

function createFiveSyntheticListings(): FixtureListing[] {
  const now = new Date().toISOString();
  const specs: Array<{
    id: string;
    title: string;
    description: string;
    priceMinor: number;
    category: string;
    condition: FixtureListing['condition'];
    marca: string;
    color: string;
    c1: [number, number, number];
    c2: [number, number, number];
  }> = [
    {
      id: 'fx_item_01',
      title: 'Auriculares inalámbricos Studio Pro',
      description: 'Cancelación activa de ruido, funda de transporte y cable USB-C incluidos.',
      priceMinor: 18500,
      category: 'Tecnología y electrónica',
      condition: 'como_nuevo',
      marca: 'AudioLab',
      color: 'Negro',
      c1: [40, 180, 90],
      c2: [20, 90, 180],
    },
    {
      id: 'fx_item_02',
      title: 'Teclado mecánico compacto 75%',
      description: 'Switches táctiles silenciosos, distribución española ISO y retroiluminación.',
      priceMinor: 6900,
      category: 'Informática',
      condition: 'buen_estado',
      marca: 'KeyCraft',
      color: 'Gris',
      c1: [185, 250, 88],
      c2: [60, 65, 60],
    },
    {
      id: 'fx_item_03',
      title: 'Lámpara de escritorio LED regulable',
      description: 'Tres temperaturas de color, brazo articulado de aluminio y base antideslizante.',
      priceMinor: 2450,
      category: 'Hogar y jardín',
      condition: 'nuevo',
      marca: 'LumaHome',
      color: 'Blanco',
      c1: [220, 180, 60],
      c2: [140, 110, 40],
    },
    {
      id: 'fx_item_04',
      title: 'Mochila impermeable portátil 16"',
      description: 'Compartimento acolchado, cremalleras selladas y bolsillo lateral para botella.',
      priceMinor: 3900,
      category: 'Moda y accesorios',
      condition: 'como_nuevo',
      marca: 'NordPack',
      color: 'Verde oliva',
      c1: [85, 115, 75],
      c2: [50, 70, 50],
    },
    {
      id: 'fx_item_05',
      title: 'Soporte vertical ajustable de aluminio',
      description: 'Compatible con portátiles y tablets, incluye almohadillas de silicona protectoras.',
      priceMinor: 1995,
      category: 'Informática',
      condition: 'buen_estado',
      marca: 'DeskLine',
      color: 'Plata',
      c1: [150, 160, 170],
      c2: [90, 100, 110],
    },
  ];

  return specs.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    priceMinor: s.priceMinor,
    currency: 'EUR',
    category: s.category,
    condition: s.condition,
    attributes: { marca: s.marca, color: s.color },
    photos: [
      makePhoto(`${s.id}_p1`, `${s.id}-1.png`, s.c1),
      makePhoto(`${s.id}_p2`, `${s.id}-2.png`, s.c2),
    ],
    deleted: false,
    publishedAt: now,
  }));
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface ParsedMultipart {
  fields: Record<string, string>;
  files: Array<{ name: string; filename: string; contentType: string; data: Buffer }>;
}

function parseMultipart(body: Buffer, contentType: string): ParsedMultipart {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!match) {
    throw new Error('Missing multipart boundary');
  }
  const boundary = Buffer.from(`--${match[1] ?? match[2]}`);
  const fields: Record<string, string> = {};
  const files: ParsedMultipart['files'] = [];

  let start = body.indexOf(boundary);
  while (start !== -1) {
    start += boundary.length;
    if (body.subarray(start, start + 2).toString('ascii') === '--') break;
    if (body.subarray(start, start + 2).toString('ascii') === '\r\n') start += 2;
    const next = body.indexOf(boundary, start);
    if (next === -1) break;
    let part = body.subarray(start, next);
    if (part.subarray(part.length - 2).toString('ascii') === '\r\n') {
      part = part.subarray(0, part.length - 2);
    }
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) {
      start = next;
      continue;
    }
    const headerStr = part.subarray(0, headerEnd).toString('utf-8');
    const content = part.subarray(headerEnd + 4);
    const dispName = /name="([^"]+)"/i.exec(headerStr)?.[1] ?? '';
    const dispFile = /filename="([^"]*)"/i.exec(headerStr)?.[1];
    const partType = /content-type:\s*([^\r\n;]+)/i.exec(headerStr)?.[1]?.trim() ?? 'application/octet-stream';

    if (dispFile !== undefined && dispFile !== '' && content.length > 0) {
      files.push({
        name: dispName,
        filename: dispFile,
        contentType: partType,
        data: Buffer.from(content),
      });
    } else if (dispName) {
      fields[dispName] = content.toString('utf-8');
    }
    start = next;
  }

  return { fields, files };
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>${escapeHtml(title)} — Mercado de Pruebas Local</title></head>
<body style="font-family:sans-serif;background:#111;color:#eee;padding:20px">
<header><strong>Mercado de Pruebas Local</strong> (fixture sintético aislado)</header>
<nav style="margin:12px 0"><a href="/listings" style="color:#B9FA58">Anuncios</a> | <a href="/publish" style="color:#B9FA58">Publicar</a></nav>
<main>${body}</main>
</body>
</html>`;
}

/**
 * Ephemeral loopback-only (127.0.0.1) generic listing marketplace fixture used
 * exclusively for automated browser automation tests. Never deployed publicly
 * and contains zero third-party marketplace selectors or branding.
 */
export class FixtureMarketplaceServer {
  private server: http.Server | null = null;
  private baseUrl = '';
  private listings = new Map<string, FixtureListing>();
  private faults: FixtureFaults = {};
  public publishRequests = 0;
  public deleteRequests = 0;

  constructor(seedListings?: FixtureListing[]) {
    const items = seedListings ?? createFiveSyntheticListings();
    for (const item of items) {
      this.listings.set(item.id, item);
    }
  }

  setFaults(faults: FixtureFaults): void {
    this.faults = { ...faults };
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getListingsSnapshot(): FixtureListing[] {
    return [...this.listings.values()].map((l) => ({
      ...l,
      attributes: { ...l.attributes },
      photos: [...l.photos],
    }));
  }

  getActiveListings(): FixtureListing[] {
    return [...this.listings.values()].filter((l) => !l.deleted);
  }

  getDeletedIds(): string[] {
    return [...this.listings.values()].filter((l) => l.deleted).map((l) => l.id);
  }

  async start(): Promise<string> {
    if (this.server) return this.baseUrl;
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res).catch((err) => {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(err instanceof Error ? err.message : 'Internal fixture error');
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once('error', reject);
      this.server?.listen(0, '127.0.0.1', () => resolve());
    });

    const address = this.server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Could not bind local fixture server on 127.0.0.1');
    }
    this.baseUrl = `http://127.0.0.1:${address.port}`;
    return this.baseUrl;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const parsedUrl = new URL(req.url ?? '/', this.baseUrl || 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    if (pathname === '/' || pathname === '/login') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      const status = this.faults.loggedOut ? 'logged_out' : 'authenticated';
      res.end(
        layout(
          'Sesión',
          `<p data-testid="auth-status" data-status="${status}">${status === 'authenticated' ? 'Sesión sintética iniciada' : 'Sesión cerrada'}</p>`,
        ),
      );
      return;
    }

    if (method === 'GET' && pathname === '/listings') {
      if (this.faults.loggedOut) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(layout('Acceso requerido', '<p data-testid="auth-status" data-status="logged_out">Sesión cerrada</p>'));
        return;
      }
      const rows = this.getActiveListings()
        .map(
          (l) => `<article data-testid="listing-card" data-listing-id="${escapeHtml(l.id)}">
            <a data-testid="listing-link" href="/listings/${escapeHtml(l.id)}">${escapeHtml(l.title)}</a>
            <span data-testid="listing-price" data-price-minor="${l.priceMinor}">${(l.priceMinor / 100).toFixed(2)} ${l.currency}</span>
            <span data-testid="listing-category">${escapeHtml(l.category)}</span>
          </article>`,
        )
        .join('\n');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          'Anuncios',
          `<p data-testid="auth-status" data-status="authenticated">Sesión sintética iniciada</p>
           <div data-testid="listings-grid">${rows || '<p>No hay anuncios.</p>'}</div>`,
        ),
      );
      return;
    }

    const mediaMatch = /^\/media\/([a-zA-Z0-9_-]+)\/(\d+)\.(png|jpg|webp)$/.exec(pathname);
    if (method === 'GET' && mediaMatch) {
      const listing = this.listings.get(mediaMatch[1]);
      const photo = listing?.photos[Number(mediaMatch[2])];
      if (!photo) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': photo.mimeType,
        'X-Photo-Sha256': photo.sha256,
      });
      res.end(photo.buffer);
      return;
    }

    const detailMatch = /^\/listings\/([a-zA-Z0-9_-]+)$/.exec(pathname);
    if (method === 'GET' && detailMatch) {
      const listing = this.listings.get(detailMatch[1]);
      if (!listing || listing.deleted || this.faults.failVerify) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(layout('No encontrado', '<p data-testid="not-found">Anuncio no disponible.</p>'));
        return;
      }
      const attrs = Object.entries(listing.attributes)
        .map(
          ([k, v]) =>
            `<li data-testid="listing-attr" data-attr-key="${escapeHtml(k)}" data-attr-value="${escapeHtml(v)}">${escapeHtml(k)}: ${escapeHtml(v)}</li>`,
        )
        .join('');
      const imgs = listing.photos
        .map(
          (p, i) =>
            `<img data-testid="listing-photo" data-order="${i}" data-sha256="${p.sha256}" src="/media/${escapeHtml(listing.id)}/${i}.png" alt="${escapeHtml(p.filename)}" />`,
        )
        .join('');
      const deleteHref = `/listings/${escapeHtml(listing.id)}/confirm-delete`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          listing.title,
          `<section data-testid="listing-detail" data-listing-id="${escapeHtml(listing.id)}">
            <h1 data-testid="detail-title">${escapeHtml(listing.title)}</h1>
            <p data-testid="detail-description">${escapeHtml(listing.description)}</p>
            <p data-testid="detail-price" data-price-minor="${listing.priceMinor}" data-currency="${listing.currency}">${(listing.priceMinor / 100).toFixed(2)} ${listing.currency}</p>
            <p data-testid="detail-category">${escapeHtml(listing.category)}</p>
            <p data-testid="detail-condition">${escapeHtml(listing.condition)}</p>
            <ul>${attrs}</ul>
            <div data-testid="detail-photos">${imgs}</div>
            <a href="${deleteHref}" data-testid="delete-listing-btn">Eliminar anuncio</a>
          </section>`,
        ),
      );
      return;
    }

    const confirmDeleteMatch = /^\/listings\/([a-zA-Z0-9_-]+)\/confirm-delete$/.exec(pathname);
    if (method === 'GET' && confirmDeleteMatch) {
      const id = confirmDeleteMatch[1];
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          'Confirmar eliminación',
          `<form method="POST" action="/listings/${escapeHtml(id)}/delete">
            <p>¿Confirmas la eliminación de ${escapeHtml(id)}?</p>
            <button type="submit" data-testid="confirm-delete-btn">Confirmar eliminación</button>
          </form>`,
        ),
      );
      return;
    }

    const deleteMatch = /^\/listings\/([a-zA-Z0-9_-]+)\/delete$/.exec(pathname);
    if (method === 'POST' && deleteMatch) {
      this.deleteRequests += 1;
      const id = deleteMatch[1];
      if (this.faults.failDelete) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(layout('Error', '<p data-testid="delete-error">No se pudo eliminar el anuncio.</p>'));
        return;
      }
      const existing = this.listings.get(id);
      if (existing) existing.deleted = true;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          'Eliminado',
          `<p data-testid="delete-confirmed" data-deleted-id="${escapeHtml(id)}">Anuncio eliminado en el entorno de pruebas.</p>`,
        ),
      );
      return;
    }

    if (method === 'GET' && pathname === '/publish') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          'Publicar anuncio',
          `<form method="POST" action="/publish" enctype="multipart/form-data">
            <label>Título <input name="title" /></label><br/>
            <label>Descripción <textarea name="description"></textarea></label><br/>
            <label>Precio (EUR) <input name="price" /></label><br/>
            <label>Moneda <input name="currency" value="EUR" /></label><br/>
            <label>Categoría <input name="category" /></label><br/>
            <label>Estado <select name="condition">
              <option value="nuevo">nuevo</option>
              <option value="como_nuevo">como_nuevo</option>
              <option value="buen_estado">buen_estado</option>
              <option value="aceptable">aceptable</option>
              <option value="para_piezas">para_piezas</option>
            </select></label><br/>
            <label>Atributos JSON <textarea name="attributes">{}</textarea></label><br/>
            <label>Fotos <input type="file" name="photos" multiple accept="image/png,image/jpeg,image/webp" /></label><br/>
            <button type="submit" data-testid="submit-publish-btn">Publicar anuncio</button>
          </form>`,
        ),
      );
      return;
    }

    if (method === 'POST' && pathname === '/publish') {
      this.publishRequests += 1;
      if (this.faults.publishDelayMs && this.faults.publishDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.faults.publishDelayMs));
      }
      if (this.faults.ambiguousPublish) {
        res.writeHead(504, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          layout(
            'Tiempo agotado',
            '<p data-testid="publish-ambiguous">Respuesta ambigua: el servidor no confirmó el resultado.</p>',
          ),
        );
        return;
      }
      if (this.faults.failPublish) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(layout('Error', '<p data-testid="form-error">Error al publicar el anuncio.</p>'));
        return;
      }

      const rawBody = await readBody(req);
      const parsed = parseMultipart(rawBody, String(req.headers['content-type'] ?? ''));
      const title = (parsed.fields.title ?? '').trim();
      const description = (parsed.fields.description ?? '').trim();
      const category = (parsed.fields.category ?? '').trim();
      const condition = (parsed.fields.condition ?? 'buen_estado') as FixtureListing['condition'];
      const currency = (parsed.fields.currency ?? 'EUR').trim();
      const priceText = (parsed.fields.price ?? '').trim().replace(',', '.');
      const priceNum = Number(priceText);
      const priceMinor = Number.isFinite(priceNum) ? Math.round(priceNum * 100) : NaN;

      if (!title || !description || !category || !Number.isFinite(priceMinor) || priceMinor <= 0) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          layout(
            'Error de validación',
            '<p data-testid="form-error">Faltan campos obligatorios o el precio no es válido.</p>',
          ),
        );
        return;
      }

      let attributes: Record<string, string> = {};
      try {
        const rawAttrs: unknown = JSON.parse(parsed.fields.attributes || '{}');
        if (rawAttrs && typeof rawAttrs === 'object' && !Array.isArray(rawAttrs)) {
          attributes = Object.fromEntries(
            Object.entries(rawAttrs as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
          );
        }
      } catch {
        attributes = {};
      }

      const newId = `fx_pub_${crypto.randomBytes(4).toString('hex')}`;
      const photos: FixturePhoto[] = parsed.files.map((f, idx) => ({
        id: `${newId}_p${idx}`,
        filename: f.filename,
        mimeType:
          f.contentType === 'image/jpeg' || f.contentType === 'image/webp'
            ? f.contentType
            : 'image/png',
        buffer: f.data,
        sha256: crypto.createHash('sha256').update(f.data).digest('hex'),
      }));

      this.listings.set(newId, {
        id: newId,
        title,
        description,
        priceMinor,
        currency: currency === 'EUR' ? 'EUR' : 'EUR',
        category,
        condition,
        attributes,
        photos,
        deleted: false,
        publishedAt: new Date().toISOString(),
      });

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        layout(
          'Publicado',
          `<p data-testid="publish-confirmed">Publicación completada</p>
           <span data-testid="published-id">${escapeHtml(newId)}</span>
           <a data-testid="published-link" href="/listings/${escapeHtml(newId)}">Ver anuncio</a>`,
        ),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}
