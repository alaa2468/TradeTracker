const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createApp } = require('../dist/backend/src/app.js');
const { readConfig } = require('../dist/backend/src/config.js');
const { FileStorage } = require('../dist/backend/src/services/fileStorage.js');
const { requestAnalysis } = require('../dist/services/analysisClient.js');
const { fetchBackendExchange, fetchBackendReference } = require('../dist/services/marketBackendClient.js');

const accessCode = 'fake-local-demo-access-code-1234';
const groqKey = 'test-groq-key';
const goldKey = 'test-gold-key';
const market = { source: 'binance', pair: 'BTC/USDT' };
const hour = 3600000;
const day = 86400000;
const dayString = time => new Date(time).toISOString().slice(0, 10);
const modelProposal = {
  action: 'WAIT', explanation: 'Unverified model text.', conflictingSignals: ['Conflicting signals.'],
  uncertainty: 'medium', uncertaintyExplanation: 'Uncertain outcome.', risks: ['Market volatility.'],
};

function providerFixtures({ invalidModel = false } = {}) {
  const calls = [];
  const now = Date.now();
  const currentHour = Math.floor(now / hour) * hour;
  const fetcher = async (input, options) => {
    const url = new URL(input);
    calls.push(url.href);
    const count = Number(url.searchParams.get('limit'));
    if (url.hostname === 'data-api.binance.vision') {
      if (url.pathname.endsWith('/price')) {
        return Response.json({ symbol: url.searchParams.get('symbol'), price: '200' });
      }
      return Response.json(Array.from({ length: count }, (_, i) => {
        const start = currentHour - (count - i - 1) * hour;
        return [start, '101', '103', '99', String(100 + i), '1', start + hour - 1, '1', 1, '1', '1', '0'];
      }));
    }
    if (url.hostname === 'api.kraken.com') {
      const key = url.searchParams.get('pair') === 'XBTUSD' ? 'XXBTZUSD' : 'XETHZUSD';
      const rows = Array.from({ length: 201 }, (_, i) =>
        [(currentHour - (200 - i) * hour) / 1000, '101', '103', '99', String(100 + i), '102', '1', 1]);
      return Response.json({ error: [], result: url.pathname.endsWith('/Ticker')
        ? { [key]: { c: ['300', '1'] } } : { [key]: rows, last: currentHour / 1000 } });
    }
    if (url.hostname === 'api.frankfurter.dev') {
      return Response.json([{ base: 'EUR', quote: 'USD', date: dayString(now - day), rate: 1.25 }]);
    }
    if (url.hostname === 'api.gold-api.com') {
      if (url.pathname === '/history') {
        assert.equal(options.headers['x-api-key'], goldKey);
        assert.equal(url.searchParams.get('groupBy'), 'day');
        return Response.json([{ day: dayString(now - day), avg_price: 3900 }]);
      }
      return Response.json({ symbol: 'XAU', price: 4000, updatedAt: new Date(now).toISOString() });
    }
    assert.equal(url.href, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options.headers.Authorization, `Bearer ${groqKey}`);
    const prompt = JSON.parse(options.body);
    assert.equal(prompt.model, 'openai/gpt-oss-20b');
    assert.equal(prompt.response_format.json_schema.strict, true);
    assert.equal(JSON.parse(prompt.messages[1].content).observations, 200);
    return Response.json({ id: 'mock-groq-request', model: prompt.model, choices: [{ finish_reason: 'stop',
      message: { content: JSON.stringify(invalidModel ? { ...modelProposal, action: ['WAIT'] } : modelProposal) } }] });
  };
  return { calls, fetcher };
}

async function setup(t, overrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'tradetrack-http-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = readConfig({ AI_FREE_TIER_CONFIRMED: 'true', GROQ_API_KEY: groqKey, AI_ACCESS_CODE: accessCode,
    GOLD_API_KEY: goldKey, TRADETRACK_STATE_FILE: join(dir, 'state.json'), ...overrides.env });
  const { calls, fetcher } = providerFixtures(overrides);
  const logs = [];
  let server, postgres;
  const prefix = 'test:' + require('node:crypto').randomUUID() + ':';
  async function stop() {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (postgres) await postgres.close();
  }
  t.after(stop);
  async function start() {
    await stop();
    let storage = new FileStorage(config.statePath);
    if (overrides.postgres) {
      assert.equal(process.env.PGDATABASE, 'tradetrack_test');
      const { PostgresStorage } = require('../dist/backend/src/services/postgresStorage.js');
      postgres = await PostgresStorage.open(readConfig(process.env).database, assert.fail);
      storage = {
        get: key => postgres.get(prefix + key),
        put: (key, value) => postgres.put(prefix + key, value),
      };
    }
    server = createApp(config, storage, fetcher, line => logs.push(line)).listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  }
  return { calls, logs, origin: await start(), start };
}

function post(origin, body = market, code = accessCode, contentType = 'application/json') {
  return fetch(origin + '/v1/analysis', { method: 'POST', headers: { Authorization: `Bearer ${code}`,
    'Content-Type': contentType }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

test('mobile market client loads Binance, Kraken, inverse Forex, and Gold over local HTTP', async t => {
  const { origin, calls } = await setup(t);
  const [binance, duplicate] = await Promise.all([
    fetchBackendExchange(origin, 'binance'), fetchBackendExchange(origin, 'binance'),
  ]);
  assert.deepEqual(binance, duplicate);
  assert.equal(binance.find(row => row.asset === 'BTC' && row.resource === 'quote').value.price, 200);
  assert.equal(binance.find(row => row.asset === 'ETH' && row.resource === 'history').value.candles.length, 24);
  assert.equal(calls.filter(url => url.includes('binance.vision')).length, 4);
  const kraken = await fetchBackendExchange(origin, 'kraken');
  assert.equal(kraken.find(row => row.asset === 'BTC' && row.resource === 'quote').value.price, 300);
  assert.equal(kraken.find(row => row.asset === 'ETH' && row.resource === 'history').value.candles.length, 24);
  const forex = await fetchBackendReference(origin, 'USD/EUR');
  assert.equal(forex.quote.value, 0.8);
  assert.equal(forex.history.kind, 'daily-reference');
  const gold = await fetchBackendReference(origin, 'XAU/USD');
  assert.equal(gold.quote.value, 4000);
  assert.equal(gold.history.kind, 'daily-average');
  assert.equal(gold.history.points[0].value, 3900);
  const historical = await fetch(origin + '/v1/gold/history');
  assert.equal((await historical.json())[0].avg_price, 3900);
  assert.equal(calls.filter(url => url.includes('gold-api.com/history')).length, 1);
});

test('AI mobile client parses a validated proposal and quota/cache persist after restart', t => checkRestart(t, false));
test('PostgreSQL preserves AI proposal and cooldown across HTTP restarts', {
  skip: process.env.TRADETRACK_TEST_PG !== '1',
}, t => checkRestart(t, true));

async function checkRestart(t, postgres) {
  const { origin, calls, logs, start } = await setup(t, { postgres });
  const signal = new AbortController().signal;
  const kraken = { source: 'kraken', pair: 'BTC/USD' };
  const first = await requestAnalysis(kraken, accessCode, origin, signal);
  assert.equal(first.proposal.action, 'WAIT');
  assert.equal(first.proposal.providerRequestId, 'mock-groq-request');
  assert.match(first.proposal.explanation, /Server-verified indicator facts/);
  assert.equal(first.cached, false);

  const restarted = await start();
  const second = await requestAnalysis(kraken, accessCode, restarted, signal);
  assert.deepEqual(second, { ...first, cached: true });
  const limited = await post(restarted, { source: 'binance', pair: 'ETH/USDT' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.equal(calls.filter(url => url.includes('api.groq.com')).length, 1);
  assert.ok(logs.some(line => JSON.parse(line).status === 200));
  assert.doesNotMatch(logs.join('\n'), new RegExp(`${accessCode}|${groqKey}|${goldKey}`));
}

test('returns JSON errors for validation, access controls, oversized requests and bad provider output', async t => {
  const { origin, calls } = await setup(t, { invalidModel: true });
  assert.equal((await post(origin, market, 'wrong')).status, 401);
  assert.equal((await post(origin, market, accessCode, 'text/plain')).status, 415);
  assert.equal((await post(origin, '{')).status, 400);
  assert.equal((await post(origin, { ...market, prompt: 'extra' })).status, 400);
  assert.equal((await post(origin, { source: 'fake', pair: 'BTC/USDT' })).status, 400);
  assert.equal((await post(origin, ' '.repeat(1025))).status, 413);
  assert.equal((await post(origin, { source: 'gold', pair: 'XAU/USD' })).status, 422);
  assert.equal((await fetch(origin + '/v1/markets/crypto/made-up')).status, 400);
  assert.equal((await fetch(origin + '/v1/markets/reference?pair=EUR%2FUSD&pair=USD%2FEUR')).status, 400);
  assert.equal((await fetch(origin + '/v1/analysis')).status, 405);
  assert.deepEqual(await (await fetch(origin + '/missing')).json(), { error: 'Not found.' });
  assert.deepEqual(calls, []);
  const invalid = await post(origin);
  assert.equal(invalid.status, 503);
  assert.match((await invalid.json()).error, /returned invalid output/);
  const cooldown = await post(origin);
  assert.equal(cooldown.status, 429);
  assert.ok(Number(cooldown.headers.get('Retry-After')) > 0);
});

test('starts with no provider keys, restricts CORS, and rate limits analysis attempts', async t => {
  const { origin, calls } = await setup(t, { env: { AI_FREE_TIER_CONFIRMED: 'false', GOLD_API_KEY: '' } });
  assert.equal((await fetch(origin + '/ready')).status, 204);
  const health = await fetch(origin + '/health', { headers: { Origin: 'http://localhost:8081' } });
  assert.equal(health.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8081');
  assert.equal((await health.json()).analysis, 'configuration-required');
  const other = await fetch(origin + '/health', { headers: { Origin: 'https://other.invalid' } });
  assert.equal(other.headers.get('Access-Control-Allow-Origin'), null);
  const preflight = await fetch(origin + '/v1/analysis', { method: 'OPTIONS', headers: {
    Origin: 'http://localhost:8081', 'Access-Control-Request-Method': 'POST',
    'Access-Control-Request-Headers': 'authorization,content-type',
  } });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  const gold = await fetchBackendReference(origin, 'XAU/USD');
  assert.equal(gold.quote.value, 4000);
  assert.match(gold.historyError, /server-only/);
  for (let i = 0; i < 10; i++) assert.equal((await post(origin)).status, 503);
  const limited = await post(origin);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  assert.deepEqual(calls, ['https://api.gold-api.com/price/XAU']);
});

test('clients keep Retry-After on non-JSON responses and reject unusable market snapshots', async t => {
  const { origin } = await setup(t);
  const limited = async () => new Response('<html>Rate limited</html>', { status: 429, headers: { 'Retry-After': '20' } });
  const signal = new AbortController().signal;
  const before = Date.now();
  for (const request of [
    () => requestAnalysis(market, accessCode, origin, signal, limited),
    () => fetchBackendExchange(origin, 'binance', signal, limited),
    () => fetchBackendReference(origin, 'EUR/USD', signal, limited),
  ]) {
    await assert.rejects(request, error => /rate limiting/.test(error.message) && error.retryAt >= before + 20000);
  }

  const rows = await fetchBackendExchange(origin, 'binance');
  const candles = rows.find(row => row.resource === 'history').value.candles;
  candles.reverse();
  await assert.rejects(fetchBackendExchange(origin, 'binance', signal, async () => Response.json(rows)), /invalid data/i);
  await assert.rejects(fetchBackendReference(origin, 'EUR/USD', signal, async () => Response.json({ retryAt: 0 })), /invalid data/i);
});
