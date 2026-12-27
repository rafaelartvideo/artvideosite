export type NfeProduct = {
  index: number; item: number; code: string; ean: string; description: string; ncm: string; cfop: string;
  unit: string; quantity: number; unitValue: number; totalValue: number; additionalInfo: string;
};
export type NfeDocument = {
  key: string; model: string; series: string; number: string; issuedAt: string; issueDate: string; operation: string;
  emitter: { document: string; name: string; tradeName: string; city: string; uf: string };
  buyer: { document: string; documentKind: "cnpj" | "cpf" | "other" | ""; name: string; city: string; uf: string };
  totalValue: number;
  products: NfeProduct[];
  additionalInfo: string;
  protocol: { statusCode: string; reason: string; receivedAt: string; number: string; authorized: boolean };
  cancelled: boolean;
  warrantyMonthsStated: number | null;
};
export function decodeXmlText(value: unknown): string;
export function warrantyMonthsFromText(text: unknown): number | null;
export function parseNfeXml(xmlText: unknown): NfeDocument | null;
export function addMonthsToIsoDate(isoDate: unknown, months: number): string;
export function maskDocument(value: unknown): string;
