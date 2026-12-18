const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-service.cjs');

test('journal sends the signed token, preserves local date and clears credentials after a 401', async t => {
  const modules = new Map();
  const auth = load('services/account.ts', modules);
  const journal = load('db/journal.ts', modules);
  const previous = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://journal.example.test';
  t.after(() => {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = previous;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({url, options});
    if (url.endsWith('/login')) return Response.json({token:'test-token'});
    if (url.endsWith('/journal')) return new Response(null, {status:401});
    return new Response(null, {status:204});
  });
  await assert.rejects(journal.journal(),/sign in/);
  await auth.authenticate(false, ' me@example.test ', 'test-only-password');
  assert.equal(calls[0].options.headers.Authorization,undefined);
  assert.equal(JSON.parse(calls[0].options.body).email,'me@example.test');
  await journal.updateTrade(8,{timestamp:new Date(2026,1,1,23,30).toISOString()});
  assert.equal(calls[1].url,'https://journal.example.test/v1/trades/8');
  assert.equal(calls[1].options.method,'PUT');
  assert.equal(JSON.parse(calls[1].options.body).tradeDate,'2026-02-01');
  assert.equal(calls[1].options.headers.Authorization,'Bearer test-token');
  await assert.rejects(journal.journal(),/401/);
  assert.equal(auth.currentToken(),'');
  await assert.rejects(journal.deleteTradeById(8),/sign in/);
  assert.equal(calls.length,3);
});
