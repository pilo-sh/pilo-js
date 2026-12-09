// Standard Webhooks (ADR-018 § 2), as Pilo signs its outbound events.
export const WEBHOOK_ID_HEADER = 'webhook-id';
export const WEBHOOK_TIMESTAMP_HEADER = 'webhook-timestamp';
export const WEBHOOK_SIGNATURE_HEADER = 'webhook-signature';
export const WEBHOOK_SECRET_PREFIX = 'whsec_';
export const WEBHOOK_SIGNATURE_VERSION = 'v1';
// How far the signed time may be from now, either way: an old capture cannot be replayed.
export const WEBHOOK_TOLERANCE_SECONDS = 300;
