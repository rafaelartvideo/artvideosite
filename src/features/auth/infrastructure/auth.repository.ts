import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { recordAuthActivity } from "./session-audit.repository";
import { isValidUsername, normalizeUsername } from "../domain/username";

export type AdminAuthenticationResult = "authenticated" | "invalid_credentials" | "inactive_user" | "ip_not_allowed" | "outside_hours" | "schedule_unavailable" | "service_unavailable";
export type AdminAuthenticationOutcome = {
  result: AdminAuthenticationResult;
  /** Mensagem pronta do servidor (ex.: horários permitidos de hoje no login fora do expediente). */
  message?: string;
};
export type AdminPasswordChangeResult = "changed" | "invalid_credentials" | "inactive_user" | "weak_password" | "update_failed";

async function functionErrorPayload(error: unknown) {
  if (!(error instanceof FunctionsHttpError)) return { message: "", code: "" };
  try {
    const payload = await error.context.json();
    return {
      message: typeof payload?.error === "string" ? payload.error : "",
      code: typeof payload?.code === "string" ? payload.code : "",
    };
  } catch {
    return { message: "", code: "" };
  }
}

export async function authenticateAdmin(identifier: string, password: string): Promise<AdminAuthenticationResult> {
  return (await authenticateAdminWithDetails(identifier, password)).result;
}

export async function authenticateAdminWithDetails(identifier: string, password: string): Promise<AdminAuthenticationOutcome> {
  const username = normalizeUsername(identifier);
  if (!isValidUsername(username) || !password) return { result: "invalid_credentials" };

  // Evita manter a tela em "Entrando..." durante timeouts do banco/Edge.
  // O sinal cancela a requisição HTTP, sem criar novas tentativas automáticas.
  let result;
  try {
    result = await supabase.functions.invoke("username-auth", {
      body: { action: "login", username, password },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { result: "service_unavailable" };
  }
  if (result.error) {
    const payload = await functionErrorPayload(result.error);
    if (payload.code === "ip_not_allowed") return { result: "ip_not_allowed" };
    if (payload.code === "outside_hours") return { result: "outside_hours", message: payload.message || undefined };
    if (payload.code === "schedule_unavailable") return { result: "schedule_unavailable" };
    if (result.error instanceof FunctionsHttpError) {
      const status = result.error.context.status;
      if (status >= 500 || payload.code === "service_unavailable"
        || payload.message.includes("Não foi possível processar a autenticação")) {
        return { result: "service_unavailable" };
      }
      if (status === 400 && payload.message.includes("Credenciais inválidas")) {
        return { result: "invalid_credentials" };
      }
    }
    return { result: "service_unavailable" };
  }
  if (!result.data?.access_token || !result.data?.refresh_token) return { result: "invalid_credentials" };

  let session;
  try {
    session = await supabase.auth.setSession({
      access_token: String(result.data.access_token),
      refresh_token: String(result.data.refresh_token),
    });
  } catch {
    return { result: "service_unavailable" };
  }
  if (session.error) return { result: "service_unavailable" };
  if (!session.data.user) return { result: "invalid_credentials" };

  // A Edge Function username-auth já verifica profiles.is_active antes de
  // autenticar. Repetir SELECT profiles após setSession acrescentava latência
  // e duplicava a checagem sem benefício; o bootstrap também valida o acesso.
  // Registro assíncrono não acrescenta latência à autenticação.
  void recordAuthActivity("login");
  return { result: "authenticated" };
}

export type CurrentSessionValidation = "allowed" | "ip_not_allowed" | "session_invalid" | "unavailable";

export async function validateCurrentSessionIp(): Promise<CurrentSessionValidation> {
  const result = await supabase.functions.invoke("username-auth", {
    body: { action: "validate_session" },
  });

  if (!result.error && result.data?.success === true) return "allowed";
  if (!result.error) return "unavailable";

  const payload = await functionErrorPayload(result.error);
  if (payload.code === "ip_not_allowed") return "ip_not_allowed";
  if (payload.message.toLowerCase().includes("não autenticado")) return "session_invalid";

  // Falha de rede/Edge Function não é motivo para derrubar uma sessão ativa.
  return "unavailable";
}

export async function changeAdminPassword(
  identifier: string,
  currentPassword: string,
  newPassword: string,
): Promise<AdminPasswordChangeResult> {
  const username = normalizeUsername(identifier);
  if (!isValidUsername(username) || !currentPassword) return "invalid_credentials";
  if (newPassword.length < 8) return "weak_password";

  const result = await supabase.functions.invoke("username-auth", {
    body: {
      action: "change_password",
      username,
      password: currentPassword,
      new_password: newPassword,
    },
  });

  if (!result.error && result.data?.success === true) return "changed";

  const payload = await functionErrorPayload(result.error);
  if (payload.code === "weak_password" || payload.message.toLowerCase().includes("requisitos de segurança")) return "weak_password";
  if (payload.message.toLowerCase().includes("credenciais inválidas")) return "invalid_credentials";
  if (payload.message.toLowerCase().includes("inativo")) return "inactive_user";
  return "update_failed";
}
