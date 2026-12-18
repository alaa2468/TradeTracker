const assert = require('node:assert/strict');
const { test } = require('node:test');
const { configuredBackend } = require('./helpers/load-service.cjs')('services/configuredBackend.ts');

test('only the local presentation origins override a configured backend', () => {
  const configured = 'https://api.example.org';
  for (const host of ['localhost', '127.0.0.1']) {
    assert.equal(configuredBackend('http://' + host + ':8181', configured), 'http://127.0.0.1:3101');
  }
  for (const origin of [undefined, 'http://localhost:8081', 'https://example.org:8181', 'http://localhost.example.org:8181']) {
    assert.equal(configuredBackend(origin, configured), configured);
  }
});
