import { Client, type ClientConfig } from 'pg';
import type { HistoryStorage } from '../../historyCache';

// Append migrations in order. Startup commits all changes before serving traffic.
const migrations = [
  'CREATE TABLE backend_state (key text PRIMARY KEY, value jsonb NOT NULL)',
];

export class PostgresStorage implements HistoryStorage {
  private constructor(private client: Client) {}

  static async open(options: ClientConfig, onDisconnect: () => void) {
    const client = new Client({ connectionTimeoutMillis: 5000, statement_timeout: 5000,
      query_timeout: 8000, keepAlive: true, ...options });
    client.on('error', onDisconnect);
    try {
      await client.connect();
      // The quota and cooldown services serialize requests within one process.
      // Keep exclusive ownership for this connection's entire lifetime.
      const lock = await client.query('SELECT pg_try_advisory_lock(84012, 1) AS acquired');
      if (!lock.rows[0].acquired) throw new Error('Backend already running.');
      await client.query('BEGIN');
      await client.query('CREATE TABLE IF NOT EXISTS schema_versions (version integer PRIMARY KEY)');
      const applied = await client.query('SELECT version FROM schema_versions ORDER BY version');
      if (applied.rows.length > migrations.length || applied.rows.some((row, i) => row.version !== i + 1)) {
        throw new Error('Incompatible database version.');
      }
      for (let i = applied.rows.length; i < migrations.length; i++) {
        await client.query(migrations[i]);
        await client.query('INSERT INTO schema_versions(version) VALUES ($1)', [i + 1]);
      }
      await client.query('COMMIT');
      return new PostgresStorage(client);
    } catch (error) {
      await client.end().catch(() => undefined); // Rolls back incomplete migrations.
      throw error;
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const result = await this.client.query('SELECT value FROM backend_state WHERE key = $1', [key]);
    return result.rows[0]?.value;
  }

  async put<T>(key: string, value: T) {
    await this.client.query(`INSERT INTO backend_state(key, value) VALUES ($1, $2::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
  }

  close() { return this.client.end(); }
}
