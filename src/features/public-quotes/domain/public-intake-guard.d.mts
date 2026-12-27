export declare const PUBLIC_INTAKE_HONEYPOT: "artvideo_contact_url";
export type PublicIntakeGuard = { started_at: number; artvideo_contact_url: string };
export declare function buildIntakeGuard(startedAt: number, honeypotValue: unknown): PublicIntakeGuard;
