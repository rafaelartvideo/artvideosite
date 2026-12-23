export const UPDATE_PUBLIC_KEY: string;
export const TRUSTED_PREFIX: string;
export const RELEASES_URL: string;
export function canonicalTextV2(m: Record<string, unknown>): Promise<string>;
export function isWellFormed(m: unknown): boolean;
export function isAuthentic(m: Record<string, unknown>, publicKeySpkiBase64?: string): Promise<boolean>;
export function toReleaseRow(m: Record<string, unknown>): Record<string, unknown>;
export function verifiedReleases(history: unknown, publicKey?: string): Promise<{ rows: Array<Record<string, unknown>>; rejected: number }>;
