import { MS_PER_SECOND } from './client.constants.js';
import { PiloWebhookVerificationError } from './errors.js';
import {
  WEBHOOK_ID_HEADER,
  WEBHOOK_SECRET_PREFIX,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_VERSION,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TOLERANCE_SECONDS,
} from './webhooks.constants.js';
import type { VerifyWebhookInput, WebhookEvent, WebhookHeaders } from './webhooks.types.js';

function header(headers: WebhookHeaders, name: string): string | undefined {
  if (typeof (headers as { get?: unknown }).get === 'function') {
    return (headers as { get(name: string): string | null }).get(name) ?? undefined;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    // A header received twice is not something Pilo sends: nothing is guessed.
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

function base64(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return undefined;
  try {
    return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/**
 * Verifies an event Pilo sent to one of your endpoints (Standard Webhooks: HMAC-SHA256 of
 * `id.timestamp.body` with the endpoint's secret) and returns it. Throws a
 * `PiloWebhookVerificationError` when the request must not be trusted: answer `400` and do
 * nothing. Pass the body exactly as received: a re-serialized JSON no longer matches.
 */
export async function verifyWebhook<Data = Record<string, unknown>>(
  input: VerifyWebhookInput,
): Promise<WebhookEvent<Data>> {
  const id = header(input.headers, WEBHOOK_ID_HEADER);
  const timestamp = header(input.headers, WEBHOOK_TIMESTAMP_HEADER);
  const signatures = header(input.headers, WEBHOOK_SIGNATURE_HEADER);
  if (!id || !timestamp || !signatures) {
    throw new PiloWebhookVerificationError('headers', 'Missing webhook signature headers');
  }

  const secret = input.secret.startsWith(WEBHOOK_SECRET_PREFIX)
    ? input.secret.slice(WEBHOOK_SECRET_PREFIX.length)
    : input.secret;
  const key = base64(secret);
  if (!key) throw new PiloWebhookVerificationError('secret', 'Invalid webhook signing secret');

  if (!/^\d{1,15}$/.test(timestamp)) {
    throw new PiloWebhookVerificationError('timestamp', 'Invalid webhook timestamp');
  }
  const tolerance = input.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (Math.abs(Date.now() / MS_PER_SECOND - Number(timestamp)) > tolerance) {
    throw new PiloWebhookVerificationError('timestamp', 'Webhook timestamp outside the tolerance');
  }

  const encoder = new TextEncoder();
  const body = typeof input.body === 'string' ? encoder.encode(input.body) : input.body;
  const signed = concat([encoder.encode(`${id}.${timestamp}.`), body]);
  const hmac = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'verify',
  ]);
  // Several signatures may be listed (a secret being rotated): any valid one is enough. Every
  // candidate is checked by the platform's own HMAC verification, which compares in constant time.
  let valid = false;
  for (const candidate of signatures.split(' ')) {
    const [version, value] = candidate.split(',');
    const signature = version === WEBHOOK_SIGNATURE_VERSION ? base64(value ?? '') : undefined;
    // oxlint-disable-next-line no-await-in-loop -- a handful of signatures, checked in turn
    if (signature && (await crypto.subtle.verify('HMAC', hmac, signature, signed))) valid = true;
  }
  if (!valid) throw new PiloWebhookVerificationError('signature', 'Invalid webhook signature');

  let event: unknown;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new PiloWebhookVerificationError('body', 'The webhook body is not JSON');
  }
  const fields = (typeof event === 'object' && event !== null ? event : {}) as Record<
    string,
    unknown
  >;
  if (typeof fields['type'] !== 'string' || typeof fields['timestamp'] !== 'string') {
    throw new PiloWebhookVerificationError('body', 'The webhook body is not an event');
  }
  return {
    id,
    type: fields['type'],
    timestamp: fields['timestamp'],
    data: (fields['data'] ?? {}) as Data,
  };
}
