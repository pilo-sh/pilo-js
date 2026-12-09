import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PiloWebhookVerificationError, verifyWebhook } from './index.js';

interface Vector {
  name: string;
  secretBase64: string;
  secretPrefixed: boolean;
  headers: Record<string, string>;
  body: string;
  valid: boolean;
  reason?: string;
  event?: { id: string; type: string; timestamp: string };
}

// Signed by Pilo's own signing code (sdks/scripts/lib/webhook-vectors.mjs); the Go SDK verifies
// the same file.
const vectors = JSON.parse(
  readFileSync(new URL('../testdata/webhook-vectors.json', import.meta.url), 'utf8'),
) as { now: number; toleranceSeconds: number; secretPrefix: string; cases: Vector[] };

const secretOf = (vector: Vector) =>
  `${vector.secretPrefixed ? vectors.secretPrefix : ''}${vector.secretBase64}`;

describe('verifyWebhook', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: vectors.now * 1000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('has vectors of both kinds', () => {
    expect(vectors.toleranceSeconds).toBe(300);
    expect(vectors.cases.filter((vector) => vector.valid).length).toBeGreaterThan(3);
    expect(vectors.cases.filter((vector) => !vector.valid).length).toBeGreaterThan(8);
  });

  it.each(vectors.cases.filter((vector) => vector.valid))('accepts $name', async (vector) => {
    const event = await verifyWebhook({
      secret: secretOf(vector),
      headers: vector.headers,
      body: vector.body,
    });
    expect(vector.event?.id).toBeTruthy();
    expect(event).toMatchObject(vector.event ?? {});
    expect(event.data).toEqual((JSON.parse(vector.body) as { data: unknown }).data);
  });

  it.each(vectors.cases.filter((vector) => !vector.valid))('refuses $name', async (vector) => {
    const verification = verifyWebhook({
      secret: secretOf(vector),
      headers: vector.headers,
      body: vector.body,
    });
    await expect(verification).rejects.toBeInstanceOf(PiloWebhookVerificationError);
    await expect(verification).rejects.toMatchObject({ reason: vector.reason });
  });

  it('reads a Headers object and a body given as bytes', async () => {
    const [vector] = vectors.cases;
    if (!vector) throw new Error('no vector');
    const event = await verifyWebhook({
      secret: secretOf(vector),
      headers: new Headers(vector.headers),
      body: new TextEncoder().encode(vector.body),
    });
    expect(event.id).toBe(vector.event?.id);
  });

  it('applies the tolerance it is given', async () => {
    const [vector] = vectors.cases;
    if (!vector) throw new Error('no vector');
    await expect(
      verifyWebhook({
        secret: secretOf(vector),
        headers: vector.headers,
        body: vector.body,
        toleranceSeconds: 1,
      }),
    ).rejects.toMatchObject({ reason: 'timestamp' });
  });

  it('refuses a signed body that is not an event', async () => {
    const body = '"just a string"';
    const key = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(32),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = await crypto.subtle.sign(
      'HMAC',
      key,
      new TextEncoder().encode(`evt_1.${vectors.now}.${body}`),
    );
    await expect(
      verifyWebhook({
        secret: Buffer.from(new Uint8Array(32)).toString('base64'),
        headers: {
          'webhook-id': 'evt_1',
          'webhook-timestamp': String(vectors.now),
          'webhook-signature': `v1,${Buffer.from(signature).toString('base64')}`,
        },
        body,
      }),
    ).rejects.toMatchObject({ reason: 'body' });
  });
});
