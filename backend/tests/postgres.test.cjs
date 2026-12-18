const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readConfig } = require('../dist/backend/src/config.js');
const { PostgresStorage } = require('../dist/backend/src/services/postgresStorage.js');

test('production requires PostgreSQL and restricts browser origins', () => {
  const env = { NODE_ENV: 'production' };
  assert.throws(() => readConfig(env), /PostgreSQL/);
  Object.assign(env, { PGHOST: 'db', PGDATABASE: 'tradetrack', PGUSER: 'tradetrack', PGPASSWORD: 'fixture' });
  assert.deepEqual(readConfig(env).corsOrigins, []);
  assert.throws(() => readConfig({ ...env, CORS_ORIGINS: 'http://example.org' }));
  assert.deepEqual(readConfig({ ...env, PGHOST: 'remote.example' }).database.ssl, { rejectUnauthorized: true });
});

test('PostgreSQL migrates, persists JSON and prevents competing quota owners', {
  skip: process.env.TRADETRACK_TEST_PG !== '1',
}, async () => {
  assert.equal(process.env.PGDATABASE, 'tradetrack_test');
  const open = () => PostgresStorage.open(readConfig(process.env).database, assert.fail);
  const key = "test:'quota";
  const first = await open();
  try {
    await assert.rejects(open(), /already running/);
    await first.put(key, { calls: 1 });
    await first.put(key, { calls: 2, data: [1, null] });
  } finally { await first.close(); }
  const second = await open();
  try {
    assert.deepEqual(await second.get(key), { calls: 2, data: [1, null] });
    assert.equal(await second.get('test:missing'), undefined);
  } finally { await second.close(); }
});
