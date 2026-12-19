// Validação pura da consulta legada (sem rede), compartilhada com os testes.
export function normalizeLegacyLookup(input) {
  const osNumber = String(input?.os_number ?? "").trim().replace(/^OS[\s#:-]*/i, "").toUpperCase();
  const phoneLast4 = String(input?.phone_last4 ?? "").replace(/\D/g, "");
  if (!/^[A-Z0-9-]{1,20}$/.test(osNumber)) {
    return { ok: false, error: "Informe o número da OS." };
  }
  if (!/^[0-9]{4}$/.test(phoneLast4)) {
    return { ok: false, error: "Informe os 4 últimos dígitos do telefone cadastrado." };
  }
  return { ok: true, osNumber, phoneLast4 };
}

// Endereço do cliente para o limite de tentativas. cf-connecting-ip é definido pela plataforma
// do Supabase em toda requisição; x-forwarded-for não é usado porque o primeiro item vem do cliente
// e pode ser trocado a cada tentativa para fugir do limite.
export function clientAddress(headers) {
  const read = (name) => String(headers?.get?.(name) ?? "").trim();
  return read("cf-connecting-ip") || read("x-real-ip") || "unknown";
}
