/**
 * Estado da tela de Atendimentos quando não há canal WhatsApp pronto.
 * - "assistente": a empresa nunca cadastrou uma conexão; o assistente de configuração inicial abre na frente.
 * - "reconectar": já existe conexão cadastrada, só está desconectada; o botão Reconectar abre as Conexões.
 * - "consultando": ainda não sabemos se existe conexão (não mostrar botão nem assistente para a tela não piscar).
 * - "somente-aviso": a pessoa não pode configurar canais; apenas o aviso, sem botão.
 */
export type EmptyChannelMode = "assistente" | "reconectar" | "consultando" | "somente-aviso";

export function emptyChannelMode(input: { canConfigure: boolean; connectionCount: number | null }): EmptyChannelMode {
  if (!input.canConfigure) return "somente-aviso";
  if (input.connectionCount === null) return "consultando";
  return input.connectionCount > 0 ? "reconectar" : "assistente";
}

export type InitialSetupStep = { id: "connect" | "team" | "operators"; title: string; summary: string; required: boolean };

export const INITIAL_SETUP_STEPS: readonly InitialSetupStep[] = [
  { id: "connect", title: "Conectar o WhatsApp", required: true,
    summary: "Ative o canal e leia o QR Code com o celular da empresa." },
  { id: "team", title: "Departamentos e filas", required: false,
    summary: "Organize os setores e como as conversas chegam a cada equipe." },
  { id: "operators", title: "Operadores", required: false,
    summary: "Defina quem atende e o perfil de cada pessoa." },
];
