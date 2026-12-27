import fs from 'node:fs/promises';
import path from 'node:path';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MiB rotation threshold

function sanitizeLogText(input: string): string {
  return input
    .replace(/(password|passwd|cookie|token|secret|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/\r?\n/g, ' ')
    .slice(0, 500);
}

export class LocalLogger {
  private readonly logFile: string;
  private queue: Promise<void> = Promise.resolve();

  constructor(logFile: string) {
    this.logFile = logFile;
  }

  info(scope: string, message: string): void {
    this.enqueue('INFO', scope, message);
  }

  warn(scope: string, message: string): void {
    this.enqueue('WARN', scope, message);
  }

  error(scope: string, message: string): void {
    this.enqueue('ERROR', scope, message);
  }

  private enqueue(level: LogLevel, scope: string, message: string): void {
    const line = `${new Date().toISOString()} [${level}] [${scope}] ${sanitizeLogText(message)}\n`;
    this.queue = this.queue
      .then(async () => {
        await fs.mkdir(path.dirname(this.logFile), { recursive: true, mode: 0o700 });
        try {
          const stat = await fs.stat(this.logFile);
          if (stat.size >= MAX_LOG_BYTES) {
            await fs.rename(this.logFile, `${this.logFile}.1`);
          }
        } catch {
          // File does not exist yet
        }
        await fs.appendFile(this.logFile, line, { encoding: 'utf-8', mode: 0o600 });
      })
      .catch(() => undefined);
  }
}
