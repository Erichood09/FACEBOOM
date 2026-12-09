import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const env = {
  FACEBOOM_ORIGINS: 'https://faceboom-46273.web.app,https://faceboom-live-test.web.app',
};

test('rejects requests from origins outside the configured allowlist', async () => {
  const response = await worker.fetch(new Request('https://worker.example/token', {
    method: 'POST',
    headers: { Origin: 'https://attacker.example' },
    body: JSON.stringify({ streamId: 'stream_123', mode: 'viewer' }),
  }), env);

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'Origin not allowed.' });
});

test('answers preflight only for an explicitly allowed origin', async () => {
  const response = await worker.fetch(new Request('https://worker.example/token', {
    method: 'OPTIONS',
    headers: { Origin: 'https://faceboom-46273.web.app' },
  }), env);

  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://faceboom-46273.web.app');
  assert.match(response.headers.get('Access-Control-Allow-Methods') || '', /POST/);
});

test('rejects methods other than POST after origin validation', async () => {
  const response = await worker.fetch(new Request('https://worker.example/token', {
    method: 'GET',
    headers: { Origin: 'https://faceboom-46273.web.app' },
  }), env);

  assert.equal(response.status, 405);
  assert.deepEqual(await response.json(), { error: 'Method not allowed.' });
});

test('requires a Firebase bearer token before reading live-session data', async () => {
  const response = await worker.fetch(new Request('https://worker.example/token', {
    method: 'POST',
    headers: { Origin: 'https://faceboom-46273.web.app', 'Content-Type': 'application/json' },
    body: JSON.stringify({ streamId: 'stream_123', mode: 'viewer' }),
  }), env);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Sign in to FACEBOOM first.' });
});
