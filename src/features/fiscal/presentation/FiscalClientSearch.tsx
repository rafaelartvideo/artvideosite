import { useEffect, useState } from "react";
import { AdminSearchTextField, type AdminSearchField } from "@/shared/ui/admin/AdminSearchPanel";

/**
 * Busca por cliente comum a todas as consultas de documentos fiscais.
 * `term` é o texto já aplicado (após a pausa na digitação) e é o que vai ao servidor.
 */
export function useFiscalClientSearch(onApply: () => void) {
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const next = input.trim();
    if (next === term) return;
    const timer = window.setTimeout(() => { setTerm(next); onApply(); }, 350);
    return () => window.clearTimeout(timer);
  }, [input, term]);
  const field: AdminSearchField = {
    value: "client", label: "Cliente",
    content: <AdminSearchTextField label="Cliente" placeholder="Nome, razão social, CPF ou CNPJ" value={input} onChange={value => setInput(value.slice(0, 120))} />,
  };
  return { term, field, active: !!(input || term), clear: () => { setInput(""); setTerm(""); } };
}
