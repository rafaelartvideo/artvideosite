export const FILE_SIGNATURE_HEADER_BYTES: number;
export type SniffedFile = { mime: string; kind: "image" | "video" | "pdf" | "executable" | "zip" | "ole" };
export function sniffFileType(bytes: Uint8Array): SniffedFile | null;
export function contentMatchesDeclaredType(sniffed: SniffedFile | null, declaredMime: string | null | undefined): boolean;
