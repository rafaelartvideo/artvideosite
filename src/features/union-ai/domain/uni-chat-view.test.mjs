import assert from "node:assert/strict";
import { test } from "node:test";
import { actionState, conversationFromHistory, filterOptions, greeting, groupThreads, isNearBottom, normalizeLocalPrefs, readPrompt, uniState, uniSuggestions, UNI_STATE_LABELS } from "./uni-chat-view.mjs";
import { parseMarkdown, speechText } from "./uni-markdown.mjs";

const now = new Date(2026, 11, 28, 15, 0);
const at = (day, hour = 10) => new Date(2026, 11, day, hour).toISOString();

test("histórico é agrupado por período pelo último uso", () => {
  const groups = groupThreads([{ id: "a", updated_at: at(28) }, { id: "b", updated_at: at(27) }, { id: "c", updated_at: at(24) }, { id: "d", updated_at: at(2) }, { id: "e", updated_at: "" }], now);
  assert.deepEqual(groups.map(g => [g.label, g.items.map(t => t.id)]), [["Hoje", ["a"]], ["Ontem", ["b"]], ["Últimos 7 dias", ["c"]], ["Últimos 30 dias", ["d"]], ["Anteriores", ["e"]]]);
  assert.deepEqual(groupThreads([], now), []);
});

test("cada cartão volta para a resposta que o criou", () => {
  const turns = [{ question: "q1", answer: "a1", created_at: at(28, 9) }, { question: "q2", answer: "a2", created_at: at(28, 11) }];
  const actions = [{ id: "velho", status: "cancelled", created_at: new Date(2026, 11, 28, 8, 59).toISOString() }, { id: "novo", status: "executed", entry_id: "e1", created_at: new Date(2026, 11, 28, 10, 59).toISOString() }];
  const { messages, rest } = conversationFromHistory(turns, actions);
  assert.deepEqual(messages.map(m => [m.text, (m.actions || []).map(a => a.id)]), [["q1", []], ["a1", ["velho"]], ["q2", []], ["a2", ["novo"]]]);
  assert.equal(messages[3].actions[0].entryId, "e1");
  assert.equal(rest.length, 0);
});

test("cartões de respostas ainda não carregadas esperam pela página anterior", () => {
  const actions = [{ id: "antigo", created_at: at(20) }, { id: "sem-data" }];
  const page = conversationFromHistory([{ question: "q", answer: "a", created_at: at(28) }], actions, { partial: true });
  assert.deepEqual(page.rest.map(a => a.id), ["antigo"]);
  assert.deepEqual(page.messages[1].actions.map(a => a.id), ["sem-data"]);
});

test("estado do cartão segue o servidor e o prazo", () => {
  const time = now.getTime();
  assert.equal(actionState({ status: "pending", expires_at: at(28, 16) }, time), "pending");
  assert.equal(actionState({ status: "pending", expires_at: at(28, 14) }, time), "expired");
  assert.equal(actionState({ status: "cancelled", message: "Substituída por uma prévia mais nova. Nada foi gravado." }), "superseded");
  assert.equal(actionState({ status: "cancelled" }), "cancelled");
  assert.equal(actionState({ status: "executed" }), "executed");
  assert.equal(actionState({ status: "estranho" }), "failed");
});

test("saudação usa o primeiro nome e a empresa ativa", () => {
  assert.deepEqual(greeting({ firstName: "Rafael Gestor", company: "Artvideo", now }), { title: "Boa tarde, Rafael!", subtitle: "Você está utilizando o Uni na Artvideo." });
  assert.equal(greeting({ now: new Date(2026, 0, 1, 8) }).title, "Bom dia!");
});

test("sugestões só aparecem com ferramenta ou permissão", () => {
  const byTools = uniSuggestions({ tools: [{ name: "consultar_estoque" }], can: () => true });
  assert.deepEqual(byTools.map(s => s.label), ["Procurar peça no estoque"]);
  const byPermission = uniSuggestions({ can: key => ["uni.use", "finance.payables.create"].includes(key) });
  assert.deepEqual(byPermission.map(s => s.label), ["Registrar uma despesa", "Diagnosticar um equipamento"]);
  assert.equal(uniSuggestions({ orderId: "os", can: () => false }).length, 3);
});

test("o indicador segue o que está acontecendo e volta a disponível", () => {
  const ready = { ready: true };
  assert.equal(uniState(ready), "available");
  assert.equal(uniState({ ...ready, phase: "recording" }), "listening");
  assert.equal(uniState({ ...ready, busy: true }), "thinking");
  assert.equal(uniState({ ...ready, busy: true, activity: "Consultando o financeiro" }), "consulting");
  assert.equal(uniState({ ...ready, busy: true, streaming: true }), "responding");
  assert.equal(uniState({ ...ready, speech: "speaking" }), "speaking");
  assert.equal(uniState({ ...ready, failed: true }), "error");
  assert.equal(uniState({ loading: true }), "connecting");
  assert.equal(uniState({}), "unavailable");
  for (const key of ["connecting", "listening", "speaking", "unavailable"]) assert.ok(UNI_STATE_LABELS[key]);
});

test("pergunta com opções é lida só no formato esperado", () => {
  assert.equal(readPrompt(undefined), undefined);
  assert.equal(readPrompt({ field: "conta", title: "?", type: "options", options: [] }), undefined);
  assert.equal(readPrompt({ field: "conta", title: "?", type: "html" }), undefined);
  assert.deepEqual(readPrompt({ field: "conta", title: "Qual conta?", type: "options", options: [{ value: "1", label: "Caixa" }, { value: 2 }] }).options, [{ value: "1", label: "Caixa" }]);
  assert.equal(readPrompt({ field: "vencimento", title: "?", type: "date" }).type, "date");
  assert.deepEqual(filterOptions([{ label: "Combustíveis" }, { label: "Aluguel" }], "combustiv").map(o => o.label), ["Combustíveis"]);
});

test("rolagem automática só perto do final", () => {
  assert.equal(isNearBottom({ scrollTop: 800, scrollHeight: 1400, clientHeight: 500 }), true);
  assert.equal(isNearBottom({ scrollTop: 100, scrollHeight: 1400, clientHeight: 500 }), false);
});

test("preferências do aparelho inválidas voltam ao padrão", () => {
  assert.deepEqual(normalizeLocalPrefs(null), { historyOpen: true, hideMascot: false, calm: false, rate: 1, voiceURI: "", voiceHistory: true, voiceTranscript: false });
  assert.equal(normalizeLocalPrefs({ historyOpen: false, rate: 9 }).rate, 1);
  assert.equal(normalizeLocalPrefs({ historyOpen: false }).historyOpen, false);
});

test("respostas com tabela viram tabela, sem HTML", () => {
  const [before, table, after] = parseMarkdown("Contas:\n\n| Conta | Valor |\n|---|---:|\n| Luz | **R$ 10** |\n| Água | R$ 5 |\nTotal: R$ 15");
  assert.equal(before.type, "paragraph");
  assert.equal(table.type, "table");
  assert.deepEqual(table.head.map(c => c[0].text), ["Conta", "Valor"]);
  assert.deepEqual(table.rows.map(r => r[1][0]), [{ type: "bold", text: "R$ 10" }, { type: "text", text: "R$ 5" }]);
  assert.equal(after.type, "paragraph");
  assert.equal(parseMarkdown("| só uma linha com barras |")[0].type, "paragraph");
  assert.ok(!speechText("| Conta | Valor |\n|---|---|\n| Luz | 10 |").includes("|"));
});
