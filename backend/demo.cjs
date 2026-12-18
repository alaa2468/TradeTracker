// Local presentation only. The PostgreSQL socket lives in a mode-0700 directory.
const { Client } = require('pg');
const { resolve } = require('node:path');
const { randomUUID } = require('node:crypto');
const { readConfig } = require('./dist/backend/src/config');
const { PostgresStorage } = require('./dist/backend/src/services/postgresStorage');
const { FileStorage } = require('./dist/backend/src/services/fileStorage');

async function demo() {
  const tests = process.argv[2] === 'test';
  const database = tests ? 'tradetrack_test' : 'tradetrack_demo';
  const host = resolve(__dirname, '.data/demo');
  const admin = new Client({ host, port: 55439, database: 'postgres', user: 'postgres', ssl: false });
  await admin.connect();
  try {
    if (!(await admin.query("SELECT 1 FROM pg_roles WHERE rolname='demo_app'")).rowCount) {
      await admin.query('CREATE ROLE demo_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE');
    }
    if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [database])).rowCount) {
      await admin.query(`CREATE DATABASE ${database} OWNER demo_app`);
    }
  } finally { await admin.end(); }

  Object.assign(process.env, {
    PGHOST: host, PGPORT: '55439', PGUSER: 'demo_app', PGDATABASE: database,
    // Socket authentication uses directory permissions, no reusable credential.
    PGPASSWORD: randomUUID(), NODE_ENV: 'development', HOST: '127.0.0.1', PORT: '3101',
    TRUST_PROXY: '0', CORS_ORIGINS: 'http://localhost:8181,http://127.0.0.1:8181',
  });
  if (tests) {
    process.env.TRADETRACK_TEST_PG = '1';
    process.exitCode = require('node:child_process').spawnSync('npm', ['test'], { stdio: 'inherit' }).status ?? 1;
    return;
  }
  const config = readConfig();
  const storage = await PostgresStorage.open(config.database, () => process.exit(1));
  try {
    // Preserve earlier local usage when switching away from file storage.
    const file = new FileStorage(config.statePath);
    const previous = await file.get('quota');
    const current = await storage.get('quota');
    if (previous) {
      const date = current && current.date > previous.date ? current.date : previous.date;
      await storage.put('quota', { date,
        calls: Math.max(previous.date === date ? previous.calls : 0, current?.date === date ? current.calls : 0),
        nextAttempt: Math.max(previous.nextAttempt, current?.nextAttempt ?? 0) });
    }
    const next = await file.get('nextAttempt');
    if (next) await storage.put('nextAttempt', Math.max(next, await storage.get('nextAttempt') ?? 0));
  } finally { await storage.close(); }
  console.info('PostgreSQL ready. Demo API at http://127.0.0.1:3101');
  require('./dist/backend/src/server');
}
demo().catch(error => {
  console.error('Demo startup failed. Check PostgreSQL and close duplicate demo servers.', error.code || '');
  process.exitCode = 1;
});
