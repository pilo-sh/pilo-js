/** Headers as a `Headers` object, or as the plain object Node and most frameworks give. */
export type WebhookHeaders =
  | { get(name: string): string | null }
  | Readonly<Record<string, string | readonly string[] | undefined>>;

export interface VerifyWebhookInput {
  /** The endpoint's signing secret (`whsec_…`), shown once when the endpoint was created. */
  secret: string;
  /** The request's headers: `webhook-id`, `webhook-timestamp` and `webhook-signature`. */
  headers: WebhookHeaders;
  /** The request's body exactly as received, before any JSON parsing. */
  body: string | Uint8Array;
  /** Seconds the signed time may differ from now. Defaults to 300. */
  toleranceSeconds?: number;
}

/** An event Pilo sent, once its signature is verified. */
export interface WebhookEvent<Data = Record<string, unknown>> {
  /** The event's id (`webhook-id`): deliveries are at least once, deduplicate on it. */
  id: string;
  /** What happened, for example `subscription.started`. */
  type: string;
  /** When Pilo recorded the change (ISO 8601). */
  timestamp: string;
  /** Ids and the few fields needed to route the event. */
  data: Data;
}
