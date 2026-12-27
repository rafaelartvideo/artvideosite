export function turnReason(reason: string | null | undefined): string {
  switch (reason) {
    case "turn_disabled": return "desativado para a empresa";
    case "turn_urls_missing": return "sem endereços cadastrados";
    case "turn_secret_missing": return "segredo do servidor ausente";
    case "turn_custom_unsupported": return "endereço personalizado não aceito pela plataforma";
    default: return "motivo desconhecido";
  }
}
