/** Sem a saúde, "Online" não garante que os serviços funcionam: a tela precisa dizer isso. */
export function HealthUnavailable({ show }: { show: boolean }) {
  return show ? <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Não foi possível verificar os serviços dos computadores. O estado "Online" pode não refletir uma falha.</p> : null;
}
