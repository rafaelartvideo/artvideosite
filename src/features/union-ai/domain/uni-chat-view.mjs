// Regras de apresentação da conversa do Uni. Sem React e sem rede: o servidor continua sendo a fonte do estado.
const DAY = 86400000;
const PERIODS = [["Hoje", 0], ["Ontem", 1], ["Últimos 7 dias", 6], ["Últimos 30 dias", 29], ["Anteriores", Infinity]];

/** Histórico agrupado pelo último uso, na ordem em que chegou do servidor. */
export function groupThreads(threads, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups = PERIODS.map(([label]) => ({ label, items: [] }));
  for (const thread of threads || []) {
    const time = Date.parse(thread.updated_at);
    const index = Number.isNaN(time) ? PERIODS.length - 1 : PERIODS.findIndex(([, days]) => time >= today - days * DAY);
    groups[index].items.push(thread);
  }
  return groups.filter(group => group.items.length);
}

const turnMessages = turn => [
  { role: "user", text: turn.question },
  { role: "assistant", text: turn.answer, model: turn.model, sources: turn.sources, consulted: turn.consulted },
];
const toAction = ({ entry_id, created_at, ...action }) => ({ ...action, entryId: entry_id || action.entryId });
// Folga entre a criação do cartão e a gravação da resposta que o mostrou.
const SAME_ANSWER_MS = 5 * 60000;

/**
 * Remonta a conversa salva, devolvendo cada cartão à resposta que o criou.
 * `rest` são os cartões de respostas mais antigas, ainda não carregadas.
 */
export function conversationFromHistory(turns, actions = [], { partial = false } = {}) {
  const list = turns || [], messages = list.flatMap(turnMessages), rest = [];
  if (!list.length) return { messages, rest: [...actions] };
  const first = Date.parse(list[0].created_at);
  for (const action of actions) {
    const created = Date.parse(action.created_at);
    if (partial && created < first - SAME_ANSWER_MS) { rest.push(action); continue; }
    let index = Number.isNaN(created) ? -1 : list.findIndex(turn => Date.parse(turn.created_at) >= created);
    if (index < 0) index = list.length - 1;
    const at = index * 2 + 1;
    messages[at] = { ...messages[at], actions: [...(messages[at].actions || []), toAction(action)] };
  }
  return { messages, rest };
}

/** Estado exibido no cartão; o prazo vencido vale mesmo antes de o servidor ser consultado de novo. */
export function actionState(action, now = Date.now()) {
  if (action.status === "pending") return action.expires_at && Date.parse(action.expires_at) <= now ? "expired" : "pending";
  if (action.status === "cancelled") return /substitu/i.test(action.message || "") ? "superseded" : "cancelled";
  return ["executed", "expired", "failed"].includes(action.status) ? action.status : "failed";
}
export const ACTION_STATE_LABELS = {
  pending: "Aguardando confirmação", executed: "Concluída", superseded: "Substituída",
  cancelled: "Descartada", expired: "Expirada", failed: "Não concluída",
};

export function greeting({ firstName, company, now = new Date() }) {
  const hour = now.getHours();
  const hello = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  const name = String(firstName || "").trim().split(/\s+/)[0];
  return {
    title: name ? `${hello}, ${name}!` : `${hello}!`,
    subtitle: company ? `Você está utilizando o Uni na ${company}.` : "Você está utilizando o Uni.",
  };
}

// Cada sugestão existe só quando há ferramenta e permissão para atendê-la.
const SUGGESTIONS = [
  { label: "Registrar uma despesa", text: "Quero registrar uma despesa", send: true, tool: "preparar_despesa", permissions: ["finance.payables.create"] },
  { label: "Ver contas a pagar", text: "Quais contas a pagar vencem nos próximos 7 dias?", send: true, tool: "consultar_financeiro", permissions: ["finance.payables.view"] },
  { label: "Consultar uma OS", text: "Mostre a OS número ", send: false, tool: "buscar_ordens_servico", permissions: ["orders.view", "orders.details.view"] },
  { label: "Procurar peça no estoque", text: "Temos em estoque a peça ", send: false, tool: "consultar_estoque", permissions: ["inventory.view"] },
  { label: "Reparos anteriores", text: "Já consertamos o modelo ", send: false, tool: "historico_reparos", permissions: ["orders.view", "orders.details.view", "orders.solve", "orders.section.equipment"] },
  { label: "Diagnosticar um equipamento", text: "Preciso de ajuda para diagnosticar um equipamento", send: true, tool: "buscar_base_tecnica", permissions: ["uni.use"] },
];
const ORDER_SUGGESTIONS = ["Analise esta OS e sugira os próximos testes seguros", "Quais são as hipóteses de defeito?", "Já consertamos este modelo antes?"];
const ORDER_TOOLS = ["detalhar_ordem_servico", "buscar_base_tecnica", "historico_reparos"];

/** `tools` é a lista informada pelo servidor; sem ela (versão anterior), valem as permissões da tela. */
export function uniSuggestions({ orderId, tools, can }) {
  if (orderId) return ORDER_SUGGESTIONS.map((text, index) => ({ label: text, text, send: true, tool: ORDER_TOOLS[index] }));
  const names = Array.isArray(tools) ? new Set(tools.map(tool => tool.name)) : null;
  return SUGGESTIONS.filter(item => names ? names.has(item.tool) : item.permissions.every(key => can(key)))
    .map(({ label, text, send, tool }) => ({ label, text, send, tool }));
}

export const UNI_STATE_LABELS = {
  available: "Disponível", connecting: "Conectando…", listening: "Ouvindo…", transcribing: "Transcrevendo…",
  thinking: "Pensando…", consulting: "Consultando o CRM…", responding: "Respondendo…", speaking: "Falando…",
  reconnecting: "Reconectando…", unavailable: "Indisponível", error: "Erro",
};

/** Estado mostrado ao lado do nome, sempre a partir do que está acontecendo de fato. */
export function uniState({ phase = "idle", speech = "idle", busy = false, activity = "", streaming = false, ready = false, loading = false, failed = false }) {
  if (phase === "requesting" || phase === "finalizing") return "connecting";
  if (phase === "recording") return "listening";
  if (phase === "transcribing") return "transcribing";
  if (speech === "loading") return "connecting";
  if (speech === "speaking") return "speaking";
  if (busy) return activity ? "consulting" : streaming ? "responding" : "thinking";
  if (!ready) return loading ? "connecting" : "unavailable";
  return failed ? "error" : "available";
}

export const TOOL_LABELS = {
  buscar_ordens_servico: "Buscar ordens de serviço", detalhar_ordem_servico: "Ler uma ordem de serviço",
  historico_reparos: "Reparos anteriores", consultar_estoque: "Estoque", consultar_produtos: "Produtos",
  consultar_clientes: "Clientes", consultar_financeiro: "Contas a pagar e a receber", consultar_logistica: "Coletas e entregas",
  buscar_base_tecnica: "Base técnica", propor_nota_os: "Nota no histórico da OS", propor_memoria_tecnica: "Memória técnica",
  preparar_despesa: "Lançar despesa",
};

/** Pergunta com respostas prontas enviada pelo servidor; formato desconhecido é ignorado. */
export function readPrompt(value) {
  if (!value || typeof value.field !== "string" || typeof value.title !== "string" || !["options", "date"].includes(value.type)) return undefined;
  const options = (Array.isArray(value.options) ? value.options : [])
    .filter(option => option && typeof option.value === "string" && typeof option.label === "string");
  if (value.type === "options" && !options.length) return undefined;
  return { field: value.field, title: value.title, type: value.type, options, draft: value.draft || {} };
}
const plain = text => String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function filterOptions(options, query) {
  const needle = plain(query).trim();
  return needle ? options.filter(option => plain(option.label).includes(needle)) : options;
}

export const isNearBottom = ({ scrollTop, scrollHeight, clientHeight }, margin = 120) => scrollHeight - scrollTop - clientHeight <= margin;

/** Preferências deste aparelho; qualquer valor inesperado volta ao padrão. */
export function normalizeLocalPrefs(value) {
  const source = value && typeof value === "object" ? value : {};
  const rate = Number(source.rate);
  return {
    historyOpen: source.historyOpen !== false,
    hideMascot: source.hideMascot === true,
    calm: source.calm === true,
    rate: rate >= 0.7 && rate <= 1.6 ? rate : 1,
    voiceURI: typeof source.voiceURI === "string" ? source.voiceURI.slice(0, 200) : "",
    voiceHistory: source.voiceHistory !== false,
    // Transcrever a própria fala tem custo e guarda mais conteúdo: só quando a pessoa liga.
    voiceTranscript: source.voiceTranscript === true,
  };
}
