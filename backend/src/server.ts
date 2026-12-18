import { createApp } from './app';
import { readConfig } from './config';
import { FileStorage } from './services/fileStorage';
import { PostgresStorage } from './services/postgresStorage';

async function start() {
  const config = readConfig();
  const storage = config.database
    ? await PostgresStorage.open(config.database, () => {
      console.error('Database connection lost. Restart required.');
      process.exit(1);
    })
    : new FileStorage(config.statePath);
  const server = createApp(config, storage).listen(config.port, config.host);
  server.once('listening', () => console.info('TradeTrack Express listening.'));
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  function shutdown() {
    setTimeout(() => process.exit(1), 50000).unref();
    server.close(async () => {
      if (storage instanceof PostgresStorage) await storage.close();
      process.exit(0);
    });
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

start().catch(() => {
  console.error('Startup failed. Check configuration, database availability, schema and single-instance ownership.');
  process.exit(1);
});
