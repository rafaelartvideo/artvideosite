export const UF_BY_IBGE_CODE: Readonly<Record<number, string>>;
export const ACCESS_KEY_PATTERN: RegExp;
export type AccessKeyFailureReason = "length" | "format" | "uf" | "model" | "check_digit";
export type ParsedAccessKey =
  | { valid: false; reason: AccessKeyFailureReason; key: string; model?: string }
  | {
      valid: true; key: string; model: "55" | "65"; documentKind: "nfe" | "nfce"; uf: string; ufCode: number;
      emitterCnpj: string; series: string; number: string; issueYear: number; issueMonth: number | null; emissionType: string;
    };
export type FiscalScan =
  | { ok: false; reason: "empty" | "not_found" | AccessKeyFailureReason; key?: string }
  | ({ ok: true; source: "key" | "url"; officialUrl: string } & Extract<ParsedAccessKey, { valid: true }>);
export function compactAccessKey(value: unknown): string;
export function accessKeyCheckDigit(first43: string): number;
export function parseAccessKey(raw: unknown): ParsedAccessKey;
export function formatAccessKey(key: string): string;
export function isOfficialFiscalUrl(value: unknown): boolean;
export function parseFiscalScan(input: unknown): FiscalScan;
export function fiscalScanErrorMessage(reason: string): string;
export function findAccessKeysInText(text: unknown): string[];
