export type NfceRetrievalResult = { status: "OK" | "NOT_FOUND" | "PENDING" | "ERROR"; xml?: string; pdfBase64?: string };
export type NfceRetrievalProvider = { id: string; retrieve(args: { key: string }): Promise<NfceRetrievalResult> };
export function resolveNfceRetrievalProvider(env?: Record<string, string | undefined>): NfceRetrievalProvider | null;
