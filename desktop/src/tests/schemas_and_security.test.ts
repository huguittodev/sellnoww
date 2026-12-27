import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createListingInputSchema,
  formatMinorUnitsEur,
  parseEurToMinorUnits,
  reminderTimeSchema,
  wallapopUrlSchema,
} from '@shared/schemas';
import {
  isTrustedIpcSender,
  isTrustedNavigationUrl,
  resolveSafeManagedPath,
  validateWallapopExternalUrl,
} from '../main/security';

describe('Monetary precision and validation', () => {
  it('parses EUR decimal strings accurately into integer cents', () => {
    expect(parseEurToMinorUnits('0')).toBe(0);
    expect(parseEurToMinorUnits('12')).toBe(1200);
    expect(parseEurToMinorUnits('19.99')).toBe(1999);
    expect(parseEurToMinorUnits('45,5')).toBe(4550);
    expect(parseEurToMinorUnits('190,05')).toBe(19005);
    expect(parseEurToMinorUnits(' 12,30 ')).toBe(1230);
  });

  it('rejects negative, malformed, float-excessive or non-numeric amounts', () => {
    expect(parseEurToMinorUnits('')).toBeNull();
    expect(parseEurToMinorUnits('-5')).toBeNull();
    expect(parseEurToMinorUnits('12.345')).toBeNull();
    expect(parseEurToMinorUnits('abc')).toBeNull();
    expect(parseEurToMinorUnits('1e5')).toBeNull();
    expect(parseEurToMinorUnits('99999999999')).toBeNull();
  });

  it('formats minor units as Spanish EUR string', () => {
    const formatted = formatMinorUnitsEur(19050);
    expect(formatted).toContain('190,50');
    expect(formatted).toContain('€');
  });

  it('rejects floating-point priceMinor in listing schema', () => {
    const result = createListingInputSchema.safeParse({
      title: 'Bicicleta',
      priceMinor: 19.99,
      category: 'Deporte y ocio',
      condition: 'buen_estado',
    });
    expect(result.success).toBe(false);
  });
});

describe('Input schemas and security guards', () => {
  it('validates Wallapop external URLs strictly', () => {
    expect(validateWallapopExternalUrl()).toBe('https://es.wallapop.com/');
    expect(validateWallapopExternalUrl('https://es.wallapop.com/item/test-123')).toContain(
      'https://es.wallapop.com/item/test-123',
    );
    expect(() => validateWallapopExternalUrl('http://es.wallapop.com/')).toThrow();
    expect(() => validateWallapopExternalUrl('https://evil.example.com/')).toThrow();
    expect(() => validateWallapopExternalUrl('https://wallapop.com.evil.com/')).toThrow();
    expect(() => validateWallapopExternalUrl('javascript:alert(1)')).toThrow();
    expect(wallapopUrlSchema.safeParse('').success).toBe(true);
    expect(wallapopUrlSchema.safeParse('https://evil.com/').success).toBe(false);
  });

  it('validates reminder time HH:MM format', () => {
    expect(reminderTimeSchema.safeParse('00:00').success).toBe(true);
    expect(reminderTimeSchema.safeParse('09:30').success).toBe(true);
    expect(reminderTimeSchema.safeParse('23:59').success).toBe(true);
    expect(reminderTimeSchema.safeParse('24:00').success).toBe(false);
    expect(reminderTimeSchema.safeParse('9:30').success).toBe(false);
  });

  it('blocks path traversal and absolute paths inside managed photo directory', () => {
    const base = path.resolve('/tmp/sellnoww-photos');
    expect(resolveSafeManagedPath(base, 'lst_1/photo.jpg')).toBe(
      path.join(base, 'lst_1', 'photo.jpg'),
    );
    expect(() => resolveSafeManagedPath(base, '../secret.txt')).toThrow();
    expect(() => resolveSafeManagedPath(base, 'lst_1/../../etc/passwd')).toThrow();
    expect(() => resolveSafeManagedPath(base, '/etc/passwd')).toThrow();
    expect(() => resolveSafeManagedPath(base, 'C:\\Windows\\system32')).toThrow();
    expect(() => resolveSafeManagedPath(base, 'lst_1/bad\0.jpg')).toThrow();
  });

  it('validates IPC sender identity and frame URL', () => {
    expect(
      isTrustedIpcSender({ senderId: 1, frameUrl: 'file:///app/index.html' }, 1, null),
    ).toBe(true);
    expect(
      isTrustedIpcSender({ senderId: 2, frameUrl: 'file:///app/index.html' }, 1, null),
    ).toBe(false);
    expect(
      isTrustedIpcSender({ senderId: 1, frameUrl: 'https://evil.example/' }, 1, null),
    ).toBe(false);
    expect(
      isTrustedIpcSender(
        { senderId: 1, frameUrl: 'http://localhost:5173/index.html' },
        1,
        'http://localhost:5173',
      ),
    ).toBe(true);
    expect(isTrustedNavigationUrl('file:///app/index.html', null)).toBe(true);
    expect(isTrustedNavigationUrl('https://es.wallapop.com/', null)).toBe(false);
  });
});
