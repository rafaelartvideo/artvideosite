export declare const VALIDATION_SOURCE: string;
export declare const CODE_TTL_SECONDS: number;
export declare const RESEND_SECONDS: number;
export declare const MAX_BODY_BYTES: number;
export declare function canonicalWhatsapp(value: unknown): string;
export declare function generateValidationCode(fill?: (buffer: Uint32Array<ArrayBuffer>) => unknown): string;
export declare function sha256Hex(text: string): Promise<string>;
export declare function hmacHex(secret: string, text: string): Promise<string>;
export declare function validationCodeHmac(rootSecret: string, input: {
  challengeId: string; organizationId: string; phone: string; code: string;
}): Promise<string>;
export declare function generateProof(): string;
export declare function safeCompanyName(value: unknown): string;
export declare function buildValidationMessage(input: { company: string; code: string }): string;
export type ValidationRequest =
  | { action: "cancel"; organizationId: string; challengeId: string }
  | { action: "verify"; organizationId: string; challengeId: string; contextId: string; phone: string; code: string }
  | { action: "send"; organizationId: string; contextId: string; phone: string; customerRef: string | null };
export declare function parseValidationRequest(input: unknown):
  | { ok: true; value: ValidationRequest; reason?: undefined }
  | { ok: false; reason: string; value?: undefined };
