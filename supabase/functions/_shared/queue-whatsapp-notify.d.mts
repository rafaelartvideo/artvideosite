export const NOTIFY_SOURCE: "union-senhas";
export const NOTIFY_ACTION: "ticket_issued";
export const MAX_CLOCK_SKEW_MS: number;
export const MAX_BODY_BYTES: number;
export const DEFAULT_ALLOWED_HOSTS: string[];

export type Failure = { ok: false; reason: string };

export function isUuid(value: unknown): boolean;
export function signEnvelope(secret: string, timestamp: string, nonce: string, body: string): Promise<string>;
export function constantTimeEqual(left: string, right: string): boolean;
export function verifyEnvelope(input: {
  secret: string;
  timestamp: string | null | undefined;
  nonce: string | null | undefined;
  signature: string | null | undefined;
  body: string;
  now?: number;
}): Promise<{ ok: true } | Failure>;
export function normalizeNotificationPhone(value: unknown): { ok: true; requested: string; withoutNinth: string | null } | Failure;
export function phoneKeys(value: unknown): string[];
export function pickVerifiedJid(reply: unknown, requested: string): { ok: true; jid: string; phone: string } | Failure;
export function providerIdFromClientId(clientMessageId: string): string;
export function validateTrackingUrl(value: unknown, allowedHosts?: string[]): { ok: true; url: string } | Failure;
export function firstNameOf(value: unknown): string;
export function validTicketNumber(value: unknown): boolean;
export function buildTicketNotificationText(input: { name?: unknown; ticketNumber: unknown; trackingUrl: string }): string;
export function parseNotificationRequest(raw: string, allowedHosts?: string[]): {
  ok: true;
  value: {
    organizationId: string;
    idempotencyKey: string;
    requestedPhone: string;
    ticketNumber: string;
    trackingUrl: string;
    customerName: string;
  };
} | Failure;
