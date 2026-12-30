// Ouve a troca de empresa e avisa o servidor sobre a que ficou para trás. Sair da conta não passa por
// aqui: sem sessão não há chamada autenticada, e a vigia do servidor desliga o que restar.
export function releaseUniContext(target, events, release) {
  let last = "";
  const onChange = event => {
    const { previousOrganizationId: previous, organizationId: next } = event.detail || {};
    if (!previous || !next || previous === next) return;
    // O evento novo e o legado chegam juntos: um pedido só por troca.
    const change = previous + ">" + next;
    if (change === last) return;
    last = change;
    queueMicrotask(() => { last = ""; });
    release(previous).catch(() => release(previous).catch(() => {}));
  };
  events.forEach(name => target.addEventListener(name, onChange));
  return () => events.forEach(name => target.removeEventListener(name, onChange));
}
