import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkPlaywrightRuntime,
  resolveBrowserLaunchOptions,
} from '../main/automation/browserService';
import { WallapopBlockedProvider } from '../main/marketplace/wallapopBlockedProvider';
import { BatchExecutionService } from '../main/services/batchExecutionService';
import { LocalLogger } from '../main/services/logger';
import { WorkflowService, isControlledTestModeEnabled } from '../main/services/workflowService';
import { buildStoragePaths, ensureStorageDirs } from '../main/storage/paths';

const tempDirs: string[] = [];

async function makeTempPaths() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sellnoww-wf-unit-'));
  tempDirs.push(dir);
  const paths = buildStoragePaths(dir);
  await ensureStorageDirs(paths);
  return { dir, paths };
}

afterEach(async () => {
  delete process.env.SELLNOWW_BROWSER_PATH;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('WorkflowService dev/prod isolation', () => {
  it('always disables controlled test mode when app is packaged', () => {
    expect(
      isControlledTestModeEnabled({
        isPackaged: true,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '1' },
      }),
    ).toBe(false);
    expect(
      isControlledTestModeEnabled({
        isPackaged: false,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '0' },
      }),
    ).toBe(false);
    expect(
      isControlledTestModeEnabled({
        isPackaged: false,
        env: { SELLNOWW_ENABLE_CONTROLLED_TEST: '1' },
      }),
    ).toBe(true);
  });

  it('keeps production mode fail-closed even if test env var is set', async () => {
    const { paths } = await makeTempPaths();
    const service = new WorkflowService({
      isPackaged: true,
      paths,
      wallapopProvider: new WallapopBlockedProvider(),
      batchExecutionService: new BatchExecutionService(),
      logger: new LocalLogger(paths.logFile),
      env: {
        SELLNOWW_ENABLE_CONTROLLED_TEST: '1',
        SELLNOWW_TEST_FIXTURE_URL: 'http://127.0.0.1:9999',
      },
    });

    expect(service.isTestMode()).toBe(false);
    expect(service.getSnapshot().state).toBe('disconnected');
    expect(service.getSnapshot().canExecute).toBe(false);

    const afterConnect = await service.connect();
    expect(afterConnect.state).toBe('integration_unavailable');
    expect(afterConnect.canExecute).toBe(false);
    expect(afterConnect.connection.connected).toBe(false);
    expect(afterConnect.connection.authorized).toBe(false);

    await expect(service.startBatch()).rejects.toThrow(/UNAUTHORIZED/);
  });

  it('surfaces interrupted recovery count on startup', async () => {
    const { paths } = await makeTempPaths();
    const service = new WorkflowService({
      isPackaged: false,
      paths,
      wallapopProvider: new WallapopBlockedProvider(),
      batchExecutionService: new BatchExecutionService(),
      logger: new LocalLogger(paths.logFile),
      interruptedRecoveryCount: 2,
      env: {},
    });

    const snap = service.getSnapshot();
    expect(snap.interruptedRecoveryCount).toBe(2);
    expect(snap.recoveryNoticeText).toContain('2');
  });
});

describe('Browser runtime detection & missing browser handling', () => {
  it('throws BROWSER_NOT_FOUND when SELLNOWW_BROWSER_PATH points to a missing binary', () => {
    process.env.SELLNOWW_BROWSER_PATH = '/nonexistent/sellnoww-missing-browser';
    expect(() => resolveBrowserLaunchOptions()).toThrow(/BROWSER_NOT_FOUND/);
    expect(checkPlaywrightRuntime()).toEqual({
      available: false,
      strategy: 'missing_browser',
    });
  });

  it('reports Playwright runtime available when no invalid override is set', () => {
    delete process.env.SELLNOWW_BROWSER_PATH;
    const status = checkPlaywrightRuntime();
    expect(status.available).toBe(true);
    expect(status.strategy.length).toBeGreaterThan(0);
  });
});
