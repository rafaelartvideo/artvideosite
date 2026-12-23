// Ponto de extensão para recuperar NFC-e (modelo 65) por um provedor específico no futuro.
//
// Hoje NENHUM provedor está contratado: `resolveNfceRetrievalProvider` devolve null e o CRM leva o usuário ao portal
// oficial da SEFAZ (e permite anexar PDF/XML/imagem manualmente). Para integrar um provedor, basta devolver aqui um
// objeto com este contrato, sem mexer na Edge Function nem nas telas:
//
//   {
//     id: "nome-do-provedor",                       // gravado em order_invoice_imports.provider
//     async retrieve({ key }) -> {                 // `key` = chave de 44 dígitos já validada, modelo 65
//       status: "OK" | "NOT_FOUND" | "PENDING" | "ERROR",
//       xml?: string,                              // XML da NFC-e (obrigatório quando OK)
//       pdfBase64?: string,                        // opcional
//     }
//   }
//
// O segredo do provedor deve vir de Edge Function Secrets, nunca do navegador, do banco ou do repositório.
export function resolveNfceRetrievalProvider(_env = {}) {
  return null;
}
