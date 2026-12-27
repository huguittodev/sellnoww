import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VersionedJsonStore } from '../main/storage/jsonStore';

const testSchema = z.object({
  schemaVersion: z.literal(1),
  count: z.number().int().nonnegative(),
  values: z.array(z.string()),
});

type TestData = z.infer<typeof testSchema>;

describe('VersionedJsonStore', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('creates default file atomically with no leftover temp files', async () => {
    const filePath = path.join(tempDir, 'state.json');
    const store = new VersionedJsonStore<TestData>({
      filePath,
      storeName: 'state',
      schema: testSchema,
      createDefault: () => ({ schemaVersion: 1, count: 0, values: [] }),
    });

    const initial = await store.read();
    expect(initial).toEqual({ schemaVersion: 1, count: 0, values: [] });

    await store.write({ schemaVersion: 1, count: 2, values: ['a', 'b'] });
    const files = await fs.readdir(tempDir);
    expect(files).toEqual(['state.json']);
    expect(await store.read()).toEqual({ schemaVersion: 1, count: 2, values: ['a', 'b'] });
  });

  it('serializes concurrent updates without losing writes', async () => {
    const filePath = path.join(tempDir, 'concurrent.json');
    const store = new VersionedJsonStore<TestData>({
      filePath,
      storeName: 'concurrent',
      schema: testSchema,
      createDefault: () => ({ schemaVersion: 1, count: 0, values: [] }),
    });

    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        store.update((cur) => ({
          ...cur,
          count: cur.count + 1,
          values: [...cur.values, `item-${i}`],
        })),
      ),
    );

    const final = await store.read();
    expect(final.count).toBe(20);
    expect(final.values).toHaveLength(20);
  });

  it('quarantines corrupted JSON and recovers cleanly with a notice', async () => {
    const filePath = path.join(tempDir, 'listings.json');
    await fs.writeFile(filePath, '{ broken json !!!', 'utf-8');

    const notices: string[] = [];
    const store = new VersionedJsonStore<TestData>({
      filePath,
      storeName: 'listings',
      schema: testSchema,
      createDefault: () => ({ schemaVersion: 1, count: 0, values: [] }),
      onRecovery: (notice) => notices.push(notice.backupPath),
    });

    const recovered = await store.read();
    expect(recovered).toEqual({ schemaVersion: 1, count: 0, values: [] });
    expect(notices).toHaveLength(1);
    const quarantinedContent = await fs.readFile(notices[0], 'utf-8');
    expect(quarantinedContent).toBe('{ broken json !!!');
  });

  it('quarantines schema-invalid JSON and recovers cleanly', async () => {
    const filePath = path.join(tempDir, 'bad-schema.json');
    await fs.writeFile(
      filePath,
      JSON.stringify({ schemaVersion: 99, wrongField: true }),
      'utf-8',
    );

    let recoveredFlag = false;
    const store = new VersionedJsonStore<TestData>({
      filePath,
      storeName: 'bad-schema',
      schema: testSchema,
      createDefault: () => ({ schemaVersion: 1, count: 0, values: [] }),
      onRecovery: () => {
        recoveredFlag = true;
      },
    });

    expect(await store.read()).toEqual({ schemaVersion: 1, count: 0, values: [] });
    expect(recoveredFlag).toBe(true);
  });
});
