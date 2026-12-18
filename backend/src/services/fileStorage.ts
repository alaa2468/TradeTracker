import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { HistoryStorage } from '../../historyCache';

// One Express process owns this file. Atomic replacement keeps the last
// completed cache and quota state readable after an interrupted write.
export class FileStorage implements HistoryStorage {
  private data: Record<string, unknown> = {};

  constructor(private readonly path: string) {
    try {
      const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid state file.');
      this.data = saved as Record<string, unknown>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Cannot read the backend state file.');
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }

  async get<T>(key: string) {
    return this.data[key] as T | undefined;
  }

  async put<T>(key: string, value: T) {
    const next = { ...this.data, [key]: value };
    const temporary = this.path + '.tmp';
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600 });
    renameSync(temporary, this.path);
    this.data = next;
  }
}
