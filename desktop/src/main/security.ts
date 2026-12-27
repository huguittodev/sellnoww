import path from 'node:path';

export const DEFAULT_WALLAPOP_URL = 'https://es.wallapop.com/';

/**
 * Validates that an external URL is strictly HTTPS and belongs to wallapop.com.
 * Falls back only when caller omits url completely; rejects non-Wallapop URLs.
 */
export function validateWallapopExternalUrl(rawUrl?: string): string {
  if (!rawUrl || rawUrl.trim() === '') {
    return DEFAULT_WALLAPOP_URL;
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten enlaces HTTPS hacia Wallapop.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'wallapop.com' && !host.endsWith('.wallapop.com')) {
    throw new Error('El enlace externo debe pertenecer al dominio wallapop.com.');
  }
  return parsed.toString();
}

/**
 * Safely resolves a relative path inside a managed base directory.
 * Rejects absolute paths, null bytes, drive prefixes, and directory traversal.
 */
export function resolveSafeManagedPath(baseDir: string, relativePath: string): string {
  if (!relativePath || relativePath.includes('\0')) {
    throw new Error('Ruta relativa inválida.');
  }
  if (path.isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath)) {
    throw new Error('No se permiten rutas absolutas.');
  }
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, relativePath);
  const prefix = normalizedBase.endsWith(path.sep) ? normalizedBase : `${normalizedBase}${path.sep}`;
  if (!candidate.startsWith(prefix)) {
    throw new Error('Se bloqueó un intento de salir del directorio gestionado.');
  }
  return candidate;
}

export interface SenderLike {
  senderId: number;
  frameUrl: string;
}

/**
 * Validates that an IPC event originates strictly from the trusted main window
 * frame (either packaged file:// or the explicit Vite dev server origin).
 */
export function isTrustedIpcSender(
  sender: SenderLike,
  expectedWebContentsId: number | null,
  allowedDevOrigin: string | null,
): boolean {
  if (expectedWebContentsId === null || sender.senderId !== expectedWebContentsId) {
    return false;
  }
  if (!sender.frameUrl) {
    return false;
  }
  try {
    const parsed = new URL(sender.frameUrl);
    if (parsed.protocol === 'file:') {
      return true;
    }
    if (allowedDevOrigin) {
      return parsed.origin === allowedDevOrigin;
    }
    return false;
  } catch {
    return false;
  }
}

export function isTrustedNavigationUrl(url: string, allowedDevOrigin: string | null): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') {
      return true;
    }
    if (allowedDevOrigin && parsed.origin === allowedDevOrigin) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function buildMediaUrl(relativePath: string): string {
  const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return `sellnoww-media://photo/${clean}`;
}
