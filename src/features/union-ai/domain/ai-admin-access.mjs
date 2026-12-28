/** Seções da administração do Uni que o usuário pode abrir na empresa ativa.
 * A leitura de documentos não depende do Uni; o histórico antigo continua visível para quem tinha ai.view.
 */
export function aiSections({ hasModule, hasPermission, isPlatformOperator = false, platformGlobal = false }) {
  const chat = hasModule("uni") && hasPermission("uni.use");
  const scoped = module => isPlatformOperator || hasModule(module);
  const documents = (scoped("document_ai") && hasPermission("document_ai.use"))
    || (scoped("ai") && hasPermission("ai.view"));
  return [
    chat && "chat",
    chat && hasPermission("uni.knowledge.manage") && "knowledge",
    chat && (hasPermission("uni.usage.view") || hasPermission("settings.update")) && "usage",
    chat && hasPermission("settings.update") && "access",
    documents && "documents",
    platformGlobal && "licensing",
    platformGlobal && "global",
  ].filter(Boolean);
}
