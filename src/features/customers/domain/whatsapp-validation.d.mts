export declare function canonicalWhatsapp(value: unknown): string;
export declare const PROOF_TTL_MS: number;
export declare const onlyCodeDigits: (value: unknown) => string;
export declare function validationErrorMessage(error: string | undefined, extra?: { attemptsLeft?: number; retryAfter?: number }): string;
export declare const endsChallenge: (error: string | undefined) => boolean;
export declare function createPendingProofStore(options?: Record<string, unknown>): PendingProofStore;
export type PendingProofStore = {
  get(organizationId: string, phone: string): string | null;
  put(organizationId: string, phone: string, proof: string): void;
  remove(organizationId: string, phone: string): void;
  keep(organizationId: string, phone: string): void;
  discardSoon(organizationId: string, phone: string, delay?: number): void;
  subscribe(listener: () => void): () => boolean;
};
export declare const pendingProofs: PendingProofStore;
export declare const rememberUnregisteredWhatsApp: (organizationId: string, phone: string, isUnregistered: boolean, now?: number) => void;
export declare const knownUnregisteredWhatsApp: (organizationId: string, phone: string, now?: number) => boolean;
export declare function orderCreationPrompt(input: {
  editingOrder: boolean;
  status: { enabled: boolean; integration_configured: boolean; connected: boolean; validated: boolean } | null | undefined;
  phone: string;
  hasPendingProof: boolean;
  isUnregistered: boolean;
}): "none" | "validate" | "unavailable";
