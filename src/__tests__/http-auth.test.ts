import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startHttpServer } from '../http.js';

const key = 'http-test-key-a456639e22a87444883c';
let server: Server | undefined;

beforeEach(() => {
  vi.stubEnv('MCP_HTTP_PORT', '0');
  vi.stubEnv('MCP_HTTP_HOST', '127.0.0.1');
  vi.stubEnv('AUTH_MODE', undefined);
  vi.stubEnv('CONDUIT_S2S_SECRET', key);
  vi.stubEnv('MCP_ALLOW_INSECURE_DEV', undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  if (server) {
    await server[Symbol.asyncDispose]();
    server = undefined;
  }
});

async function listen() {
  server = await startHttpServer();
  const { address, port } = server.address() as AddressInfo;
  expect(address).toBe('127.0.0.1');
  return `http://127.0.0.1:${port}`;
}

function ping(base: string, signingKey?: string) {
  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  });
  if (signingKey) {
    const message = `t=${Math.floor(Date.now() / 1000)}`;
    const signature = createHmac('sha256', signingKey).update(message).digest('hex');
    headers.set('X-Gateway-S2S', `${message},v1=${signature}`);
  }
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 1 }),
  });
}

describe('HTTP startup', () => {
  it.each([undefined, '', '   '])('rejects an empty signing key (%s)', async (value) => {
    vi.stubEnv('CONDUIT_S2S_SECRET', value);
    await expect(listen()).rejects.toThrow(/CONDUIT_S2S_SECRET is empty/);
  });

  it.each([undefined, '1'])('rejects placeholders with dev flag %s', async (flag) => {
    vi.stubEnv('CONDUIT_S2S_SECRET', '  ChangeMe  ');
    vi.stubEnv('MCP_ALLOW_INSECURE_DEV', flag);
    await expect(listen()).rejects.toThrow(/^CONDUIT_S2S_SECRET is a known placeholder\.$/);
  });

  it.each([undefined, '1'])('rejects a 31-character key after trimming with dev flag %s', async (flag) => {
    vi.stubEnv('CONDUIT_S2S_SECRET', ` ${'a'.repeat(31)} `);
    vi.stubEnv('MCP_ALLOW_INSECURE_DEV', flag);
    await expect(listen()).rejects.toThrow(/^CONDUIT_S2S_SECRET must be at least 32 characters after trimming\.$/);
  });

  it('starts with a 32-character signing key', async () => {
    const signingKey = 'a'.repeat(32);
    vi.stubEnv('CONDUIT_S2S_SECRET', signingKey);
    expect((await ping(await listen(), signingKey)).status).toBe(200);
  });

  it('rejects an unknown AUTH_MODE even in local development', async () => {
    vi.stubEnv('AUTH_MODE', 'gatway');
    vi.stubEnv('MCP_ALLOW_INSECURE_DEV', '1');
    await expect(listen()).rejects.toThrow(/Invalid AUTH_MODE/);
  });

  it('allows unsigned local requests only on loopback with the dev flag and an empty key', async () => {
    vi.stubEnv('MCP_HTTP_HOST', '0.0.0.0');
    vi.stubEnv('CONDUIT_S2S_SECRET', '');
    vi.stubEnv('MCP_ALLOW_INSECURE_DEV', '1');
    const response = await ping(await listen());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 1, result: {} });
  });
});

describe('HTTP signing', () => {
  it.each([undefined, '', 'env', 'gateway'])('enforces S2S with AUTH_MODE=%s', async (mode) => {
    vi.stubEnv('AUTH_MODE', mode);
    vi.stubEnv('MCP_ALLOW_INSECURE_DEV', '1');
    const base = await listen();
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ mode: mode === 'gateway' ? 'gateway' : 'standalone' });
    expect((await ping(base)).status).toBe(401);
    expect((await ping(base, 'b'.repeat(32))).status).toBe(401);
    const response = await ping(base, key);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 1, result: {} });
  });
});
