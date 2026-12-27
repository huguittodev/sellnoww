import { existsSync, readdirSync } from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from 'playwright-core';

export interface BrowserLaunchResolution {
  strategy: 'env_override' | 'msedge_channel' | 'chrome_channel' | 'playwright_default' | 'playwright_cache' | 'system_binary';
  executablePath?: string;
  channel?: 'msedge' | 'chrome';
}

export interface BrowserRuntimeMetrics {
  startupMs: number;
  browserPid: number | null;
  resolution: BrowserLaunchResolution;
}

export interface PlaywrightRuntimeCheck {
  available: boolean;
  strategy: string;
}

export function resolveBrowserLaunchOptions(): BrowserLaunchResolution {
  const rawOverride = process.env.SELLNOWW_BROWSER_PATH;
  const override = rawOverride?.trim();
  if (override) {
    if (!existsSync(override)) {
      throw new Error(
        `BROWSER_NOT_FOUND: No se encontró el navegador configurado en "${override}". Verifica que Microsoft Edge o Google Chrome estén instalados.`,
      );
    }
    return { strategy: 'env_override', executablePath: override };
  }

  if (process.platform === 'win32') {
    const edgePaths = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    if (edgePaths.some((p) => existsSync(p))) {
      return { strategy: 'msedge_channel', channel: 'msedge' };
    }
    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    if (chromePaths.some((p) => existsSync(p))) {
      return { strategy: 'chrome_channel', channel: 'chrome' };
    }
    return { strategy: 'playwright_default' };
  }

  const defaultExe = chromium.executablePath();
  if (existsSync(defaultExe)) {
    return { strategy: 'playwright_default', executablePath: defaultExe };
  }

  // Reuse an already-cached Playwright Chromium revision to avoid extra downloads
  const cacheRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (existsSync(cacheRoot)) {
    const dirs = readdirSync(cacheRoot)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      for (const rel of [
        path.join('chrome-linux64', 'chrome'),
        path.join('chrome-linux', 'chrome'),
      ]) {
        const candidate = path.join(cacheRoot, dir, rel);
        if (existsSync(candidate)) {
          return { strategy: 'playwright_cache', executablePath: candidate };
        }
      }
    }
  }

  for (const bin of ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']) {
    if (existsSync(bin)) {
      return { strategy: 'system_binary', executablePath: bin };
    }
  }

  return { strategy: 'playwright_default' };
}

export function checkPlaywrightRuntime(): PlaywrightRuntimeCheck {
  try {
    if (typeof chromium.launch !== 'function') {
      return { available: false, strategy: 'unavailable' };
    }
    const resolution = resolveBrowserLaunchOptions();
    return { available: true, strategy: resolution.strategy };
  } catch {
    return { available: false, strategy: 'missing_browser' };
  }
}

export interface BrowserAutomationOptions {
  allowedOrigin: string;
  headless?: boolean;
  timeoutMs?: number;
  onProgress?: (message: string) => void;
}

/**
 * Minimal, controlled Playwright browser lifecycle wrapper kept exclusively
 * inside the Electron main process. Never exposes raw browser controls to the renderer.
 */
export class BrowserAutomationService {
  private readonly allowedOrigin: string;
  private readonly headless: boolean;
  private readonly timeoutMs: number;
  private readonly onProgress?: (message: string) => void;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private metrics: BrowserRuntimeMetrics | null = null;
  private aborted = false;

  constructor(options: BrowserAutomationOptions) {
    this.allowedOrigin = new URL(options.allowedOrigin).origin;
    this.headless = options.headless ?? true;
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.onProgress = options.onProgress;
  }

  isRunning(): boolean {
    return Boolean(this.browser && this.browser.isConnected());
  }

  getMetrics(): BrowserRuntimeMetrics | null {
    return this.metrics ? { ...this.metrics } : null;
  }

  cancel(): void {
    this.aborted = true;
  }

  isCancelled(): boolean {
    return this.aborted;
  }

  private assertNotCancelled(): void {
    if (this.aborted) {
      throw new Error('Operación cancelada por el usuario.');
    }
  }

  async launch(): Promise<BrowserRuntimeMetrics> {
    if (this.browser && this.browser.isConnected() && this.metrics) {
      return this.metrics;
    }
    this.aborted = false;
    const resolution = resolveBrowserLaunchOptions();
    const args: string[] = [];
    if (process.platform === 'linux') {
      args.push('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox');
    }
    const launchOpts: LaunchOptions = {
      headless: this.headless,
      timeout: this.timeoutMs,
      args,
      ...(resolution.channel ? { channel: resolution.channel } : {}),
      ...(resolution.executablePath ? { executablePath: resolution.executablePath } : {}),
    };

    const t0 = performance.now();
    this.onProgress?.('Iniciando navegador local...');
    try {
      this.browser = await chromium.launch(launchOpts);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/ENOENT|Executable doesn't exist|not found|Failed to launch/i.test(msg)) {
        throw new Error(
          'BROWSER_NOT_FOUND: No se encontró un navegador compatible (Microsoft Edge, Google Chrome o Chromium). Instala uno e inténtalo de nuevo.',
          { cause: err },
        );
      }
      throw err;
    }
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(this.timeoutMs);

    const startupMs = Math.round(performance.now() - t0);
    const getProc = (this.browser as unknown as { process?: () => ChildProcess | null }).process;
    const proc = typeof getProc === 'function' ? getProc.call(this.browser) : null;
    this.metrics = {
      startupMs,
      browserPid: proc?.pid ?? null,
      resolution,
    };
    return this.metrics;
  }

  async getPage(): Promise<Page> {
    this.assertNotCancelled();
    if (!this.browser || !this.browser.isConnected() || !this.page || this.page.isClosed()) {
      throw new Error('El navegador no está conectado o se cerró inesperadamente.');
    }
    return this.page;
  }

  async navigate(url: string): Promise<Page> {
    this.assertNotCancelled();
    const target = new URL(url);
    if (target.origin !== this.allowedOrigin) {
      throw new Error(`Navegación bloqueada fuera del origen autorizado (${this.allowedOrigin}).`);
    }
    const page = await this.getPage();
    await page.goto(target.toString(), {
      waitUntil: 'domcontentloaded',
      timeout: this.timeoutMs,
    });
    return page;
  }

  async shutdown(): Promise<void> {
    const browser = this.browser;
    const context = this.context;
    this.page = null;
    this.context = null;
    this.browser = null;

    try {
      await context?.close();
    } catch {
      // Ignore already closed context
    }
    if (browser) {
      try {
        await browser.close();
      } catch {
        const getProc = (browser as unknown as { process?: () => ChildProcess | null }).process;
        const proc = typeof getProc === 'function' ? getProc.call(browser) : null;
        if (proc && !proc.killed) {
          proc.kill('SIGKILL');
        }
      }
    }
  }

  /** Force-closes/kills the underlying browser solely for interruption-recovery tests. */
  async simulateCrash(): Promise<void> {
    if (this.browser) {
      const getProc = (this.browser as unknown as { process?: () => ChildProcess | null }).process;
      const proc = typeof getProc === 'function' ? getProc.call(this.browser) : null;
      if (proc && !proc.killed) {
        proc.kill('SIGKILL');
      }
    }
    await this.shutdown();
  }
}
