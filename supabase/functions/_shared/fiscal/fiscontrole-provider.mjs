// Server-only adapter. No browser imports, credentials, or production writes.
import {fiscalDocumentFilters,nfePeriodQuery,projectNfePeriodPage} from "./fiscal-document-filters.mjs";
const BASE = "https://www.fiscontrole.com.br/app/api/v1";
const EMISSION = BASE + "/emissao-api/v1";
const TYPES = new Set(["nfe", "nfce", "cte", "nfse", "eventonfe", "eventocte"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CNPJ = /^\d{14}$/;
const EMISSION_READ = new Set(["bootstrap", "catalog", "list", "detail", "download", "panel_detail", "panel_download", "preparation_options", "nfe_preparation_options", "partner_capabilities","partner_catalog_search","partner_profile_list","partner_series_list","partner_classifications","partner_profile_options","partner_grants","product_gtin","cte_start","cte_preparation_options","cte_detail","cte_status"]);
const DRAFT = new Set(["create", "save", "validate", "prepare_nfse", "prepare_nfe", "partner_draft_delete","partner_catalog_save","partner_profile_save","reconcile","cte_prepare","company_csc"]);
const EXTERNAL = new Set(["issue", "process_pending", "event", "cte_event", "cte_reconcile"]);
// Sem Idempotency-Key: só retomam o que já foi registrado no provedor.
const UNKEYED = new Set(["process_pending", "cte_reconcile"]);
// Gravações da NFC-e (65) e do CT-e (57). Liberadas apenas pelo fluxo próprio
// desses modelos, que confere perfil, permissão e estado antes de chamar.
export function directEmissionWrite(operation,payload,confirm){
  const keys=Object.keys(payload).sort().join(",");
  const id=UUID.test(payload.id||"");
  if(operation==="create")return keys==="commercial,model,series"&&["65","57"].includes(payload.model);
  if(operation==="save")return keys==="commercial,id,revision"&&id&&Number.isSafeInteger(payload.revision)&&payload.revision>=0;
  if(operation==="validate")return keys==="id,profile_id,profile_version"&&id;
  if(["issue","process_pending","cte_reconcile"].includes(operation))return keys==="id"&&id;
  if(["event","cte_event"].includes(operation))return keys==="event,id,kind"&&id&&["cancel","correct"].includes(payload.kind);
  if(operation==="company_csc")return confirm===true&&keys==="csc,csc_id";
  if(operation==="partner_profile_save")return confirm===true&&payload.model==="65";
  return operation==="cte_prepare"&&confirm===true;
}

export class FiscalProviderError extends Error {
  constructor(message, { status = 0, uncertain = false, providerCode = null, phase = "transport", validationFields = [], validationMessage = null, fieldMessages = null } = {}) {
    super(message);
    this.name = "FiscalProviderError";
    this.status = status;
    this.uncertain = uncertain;
    this.providerCode = providerCode;
    this.phase = phase;
    this.validationFields = validationFields;
    this.validationMessage = validationMessage;
    this.fieldMessages = fieldMessages;
  }
}
// Mensagens por campo da preparação fiscal. Só nomes de campo conhecidos e texto curto sem dados.
export function safeFieldMessages(result){
  const source=result?.error?.fields??result?.fields;
  if(!source||typeof source!=="object"||Array.isArray(source))return null;
  const entries=Object.entries(source).slice(0,30).flatMap(([name,value])=>{
    if(!/^[a-z][a-z0-9_]{0,39}$/.test(name)||typeof value!=="string")return [];
    const message=safeFiscalValidationMessage({error:value},{},null);
    return message?[[name,message.slice(0,200)]]:[];
  });
  return entries.length?Object.fromEntries(entries):null;
}
// Contratos de gravação da preparação (ver preparation-forms.mjs).
export function validPreparationPayload(operation,payload){
  if(!Object.entries(payload).every(([key,value])=>/^[a-z][a-z0-9_]{0,39}$/.test(key)&&(typeof value==="boolean"||typeof value==="string"&&value.length<=300||["version","expected_version"].includes(key)&&Number.isSafeInteger(value)&&value>=0)))return false;
  if(operation==="prepare_nfe")return payload.fiscal_version==="domestic-20261125"&&payload.confirmed_scope===true&&Number.isSafeInteger(payload.version)&&["confirmed_tax","confirmed_numbering","confirmed_habilitation","confirmed_expanded"].every(k=>payload[k]===true);
  return payload.guided_version==="aracaju-guided-1"&&Number.isSafeInteger(payload.expected_version)&&["municipal_habilitation_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"].every(k=>payload[k]===true);
}
// Return a bounded, redacted validation explanation only to the authorized
// fiscal administrator. Never log raw provider text or response bodies.
export function safeFiscalValidationMessage(result,body,token){
  const e=result?.error;
  const candidates=[typeof e==="string"?e:null,e?.message,e?.mensagem,e?.detail,result?.message,result?.mensagem,result?.detail];
  const raw=candidates.find(v=>typeof v==="string"&&v.trim());
  if(!raw)return null;
  let message=raw.slice(0,2000).replace(/[\p{Cc}\p{Cf}]/gu," ").trim();
  if(/<[^>]+>|-----BEGIN|\b(?:bearer|token|password|senha|secret|private[_ -]?key|certificado|credencial)\b/i.test(message))return null;
  const values=[];
  function collect(v,depth=0){
    if(depth>8||values.length>150)return;
    if(typeof v==="string"&&v.length>=3)values.push(v);
    else if(v&&typeof v==="object")Object.values(v).forEach(x=>collect(x,depth+1));
  }
  collect(body?.payload?.commercial);
  if(typeof token==="string"&&token.length>=3)values.push(token);
  for(const value of [...new Set(values)].sort((a,b)=>b.length-a.length)){
    message=message.replace(new RegExp(value.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, char => "\\"+char),"gi"),"[oculto]");
  }
  message=message.replace(/https?:\/\/\S+/gi,"[oculto]").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,"[oculto]")
    .replace(/\b\d[\d.\-/ ]{5,}\d\b/g,"[oculto]")
    .replace(/\b[A-Za-z0-9_+/=-]{25,}\b/g,"[oculto]")
    .replace(/\s+/g," ").trim();
  return message.slice(0,400)||null;
}
function requireThat(condition, message) {
  if (!condition) throw new TypeError(message);
}
function validateContext(company, environment) {
  requireThat(Number.isSafeInteger(company) && company > 0, "Empresa externa inválida");
  requireThat(environment === 1 || environment === 2, "Ambiente inválido");
}
function validObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function createFiscontroleProvider({ token, fetchImpl = globalThis.fetch, timeoutMs = 15000, allowHomologationWrites = false, allowNfseProductionDrafts = false, allowNfseProductionIssue = false, allowNfseProductionPreparation = false, allowNfseProductionCancel = false, allowGoodsProductionPreparation = false, allowGoodsProductionDrafts = false, allowGoodsProductionIssue = false, allowGoodsProductionEvents = false, allowProductionDraftSave = false, allowPartnerDraftDelete = false, allowPartnerCatalogWrite = false, allowPartnerAuthorization = false, allowNfseReconciliation = false, allowPartnerProfileWrite = false, allowDirectEmission = false } = {}) {
  requireThat(typeof token === "string" && token.trim() === token && token.length > 0 && !/\s/.test(token), "Token de sessão inválido");
  requireThat(typeof fetchImpl === "function" && Number.isSafeInteger(timeoutMs) && timeoutMs > 0, "Transporte inválido");
  async function post(url, body, { key, emission = false, mutation = false, diagnosticCommercial } = {}) {
    const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
    if (key) headers["Idempotency-Key"] = key;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal, redirect: "error" });
      let result;
      try { result = await response.json(); }
      catch {
        throw new FiscalProviderError("Resposta fiscal sem JSON válido", {status:response.status,uncertain:mutation,phase:"response_json"});
      }
      // Retain only bounded symbolic error codes. Never surface raw provider
      // messages, payloads, credentials or customer data in logs or browser.
      const rawCode=emission?(result?.error?.code??result?.code):null;
      const codeText=typeof rawCode==="string"?rawCode:typeof rawCode==="number"&&Number.isSafeInteger(rawCode)?String(rawCode):"";
      const providerCode=/^(?:[A-Za-z][A-Za-z0-9_-]{1,39}|\d{1,6})$/.test(codeText)?codeText:null;
      // Extract only documented commercial field names from validation
      // diagnostics. Never include the provider's raw text or submitted values.
      const known=["model","series","commercial","customer","tax_id","name","email","phone","ie_indicator","address","street","number","district","city","uf","municipality","postal_code","items","catalog_code","description","quantity","unit_price","discount","payment","type","amount","profile_id","profile_version"];
      const diagnostic=emission&&(!response.ok||result?.ok!==true)?JSON.stringify({error:result?.error,message:result?.message,detail:result?.detail,errors:result?.errors}).slice(0,12000):"";
      const validationFields=known.filter(field=>new RegExp("(^|[^A-Za-z0-9_])"+field+"([^A-Za-z0-9_]|$)","i").test(diagnostic));
      const validationMessage=emission&&!url.endsWith("/company_csc")&&(response.status===422||diagnosticCommercial&&result?.ok!==true)?safeFiscalValidationMessage(result,diagnosticCommercial?{payload:{commercial:diagnosticCommercial}}:body,token):null;
      const fieldMessages=emission&&/\/prepare_(nfe|nfse)$/.test(url)&&(!response.ok||result?.ok!==true)?safeFieldMessages(result):null;
      if (!response.ok) throw new FiscalProviderError("Falha HTTP do provedor fiscal", {status:response.status,uncertain:mutation&&(response.status>=500||response.status===408||response.status===429),providerCode,validationFields,validationMessage,fieldMessages,phase:"http"});
      if (!validObject(result)) throw new FiscalProviderError("Resposta fiscal inválida", {status:response.status,uncertain:mutation,phase:"response_shape"});
      if (emission && result.ok !== true) throw new FiscalProviderError("Operação fiscal não confirmada pelo provedor", {status:response.status,uncertain:mutation,providerCode,validationFields,validationMessage,fieldMessages,phase:"provider_error"});
      return emission ? result.data : result;
    } catch (error) {
      if (error instanceof FiscalProviderError) throw error;
      // Never propagate remote payloads, tokens or raw network errors to clients.
      throw new FiscalProviderError("Comunicação fiscal inconclusiva", { uncertain: mutation });
    } finally {
      clearTimeout(timeout);
    }
  }
  function documentType(type, cnpj) {
    requireThat(TYPES.has(type), "Tipo de documento inválido");
    requireThat(typeof cnpj === "string" && CNPJ.test(cnpj), "CNPJ inválido");
  }
  return Object.freeze({
    provider: "fiscontrole",
    listCompanies: () => post(BASE + "/listadfe/empresa", {}),
    listDocuments({ type, cnpj, cursor = 0, limit = 50, filters = {} }) {
      documentType(type, cnpj);
      requireThat(Number.isSafeInteger(cursor) && cursor >= 0, "Cursor inválido");
      requireThat(Number.isSafeInteger(limit) && limit >= 1 && limit <= 100, "Limite inválido");
      requireThat(validObject(filters) && Object.keys(filters).every(k => ["data_ini", "data_fim", "ator"].includes(k)), "Filtros inválidos");
      const { data_ini: start, data_fim: end, ator } = filters;
      if (start !== undefined || end !== undefined) {
        const day = value => {
          if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
          const n = Date.parse(value + "T00:00:00Z");
          return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === value ? n : NaN;
        };
        const distance = (day(end) - day(start)) / 86400000;
        requireThat(Number.isInteger(distance) && distance >= 0 && distance <= 365, "Período inválido");
      }
      if (ator !== undefined) {
        const actors = { nfe: ["EMIT","DEST","AUT","TRANS"], nfce: ["EMIT","DEST","AUT","TRANS"], cte: ["EMIT","DEST","EXPED","RECEB","REMET","TOMA"], nfse: ["PREST","TOMAD"] };
        requireThat(actors[type]?.includes(ator), "Ator inválido para o modelo");
      }
      return post(BASE + "/documentos-api/v2/" + type + "/listar", { ...filters, cnpj, ultimo_id: cursor, limite: limit });
    },
    async listNfePeriod({cnpj,filters,page=1,limit=50}){
      const query=nfePeriodQuery(cnpj,filters,page,limit);
      return projectNfePeriodPage(await post(BASE+"/listadfe/nfe/paginada",query),query);
    },
    getXml({ type, cnpj, id }) {
      documentType(type, cnpj);
      requireThat(Number.isSafeInteger(id) && id > 0, "Identificador de XML inválido");
      return post(BASE + "/documentos-api/v2/" + type + "/xml", { cnpj, id });
    },
    getPdfByKey({type,key}) {
      requireThat(["nfe","cte"].includes(type)&&typeof key==="string"&&/^\d{44}$/.test(key), "Chave de documento inválida");
      return post(BASE + "/dfe/download/da", {chave:key});
    },
    emission({ operation, company, environment, payload = {}, confirm = false, key, diagnosticCommercial }) {
      validateContext(company, environment);
      const administration=allowPartnerAuthorization===true&&["partner_register","partner_revoke","partner_grants"].includes(operation);
      const read = EMISSION_READ.has(operation)&&(!["partner_grants"].includes(operation)||administration);
      const draft = DRAFT.has(operation)||administration&&operation!=="partner_grants";
      const external = EXTERNAL.has(operation);
      requireThat(read || draft || external, "Operação de emissão desconhecida");
      requireThat(validObject(payload), "Payload inválido");
      requireThat(Object.keys(payload).every(k => !["tenant","client","user","certificate","signature","private_key"].includes(k)), "Contexto fiscal não permitido");
      if (!read) {
        const nfseDraft=environment===1&&allowNfseProductionDrafts===true&&
          (operation==="create"&&payload.model==="NFSE"||operation==="validate"&&UUID.test(payload.id||"")&&Object.keys(payload).every(k=>["id","profile_id","profile_version"].includes(k)));
        const nfseIssue=environment===1&&allowNfseProductionIssue===true&&["issue","process_pending"].includes(operation)&&Object.keys(payload).length===1&&UUID.test(payload.id||"");
        const nfseReconcile=operation==="reconcile"&&environment===1&&allowNfseReconciliation===true&&confirm===true&&Object.keys(payload).length===1&&UUID.test(payload.id||"");
        const nfsePrep=environment===1&&allowNfseProductionPreparation===true&&operation==="prepare_nfse";
        const nfseCancel=environment===1&&allowNfseProductionCancel===true&&(operation==="event"&&payload.kind==="cancel"&&UUID.test(payload.id||"")||operation==="process_pending"&&Object.keys(payload).length===1&&UUID.test(payload.id||""));
        const goodsPrep=environment===1&&allowGoodsProductionPreparation===true&&operation==="prepare_nfe";
        const itemProfiles=payload.item_profiles;
        const itemProfilesValid=itemProfiles===undefined||validObject(itemProfiles)&&Object.keys(itemProfiles).length<=10&&Object.entries(itemProfiles).every(([k,v])=>/^[A-Za-z0-9_.-]{1,80}$/.test(k)&&validObject(v)&&Object.keys(v).length===2&&[v.id,v.version].every(x=>typeof x==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(x)||Number.isSafeInteger(x)&&x>0));
        const goodsDraft=environment===1&&allowGoodsProductionDrafts===true&&(operation==="create"&&payload.model==="55"||operation==="validate"&&UUID.test(payload.id||"")&&Object.keys(payload).every(k=>["id","profile_id","profile_version","item_profiles"].includes(k))&&itemProfilesValid);
        const goodsIssue=environment===1&&allowGoodsProductionIssue===true&&["issue","process_pending"].includes(operation)&&Object.keys(payload).length===1&&UUID.test(payload.id||"");
        const goodsEvents=environment===1&&allowGoodsProductionEvents===true&&((operation==="event"&&["cancel","correct"].includes(payload.kind)&&UUID.test(payload.id||""))||(operation==="process_pending"&&Object.keys(payload).length===1&&UUID.test(payload.id||"")));
        const save=environment===1&&allowProductionDraftSave===true&&operation==="save"&&UUID.test(payload.id||"")&&Number.isSafeInteger(payload.revision)&&payload.revision>=0&&validObject(payload.commercial)&&Object.keys(payload).length===3;
        const deleting=operation==="partner_draft_delete"&&allowPartnerDraftDelete===true&&environment===1&&UUID.test(payload.id||"")&&Number.isSafeInteger(payload.revision)&&payload.revision>=0&&payload.confirmed===true&&Object.keys(payload).length===3;
        const partnerCatalog=operation==="partner_catalog_save"&&allowPartnerCatalogWrite===true&&confirm===true&&payload.confirmed===true&&validObject(payload.data)&&(payload.kind==="55"||["NFSE","customer"].includes(payload.kind)&&Object.keys(payload.data).length===1&&payload.data.active===false&&(typeof payload.id==="string"&&/^[A-Za-z0-9_.-]{1,100}$/.test(payload.id)||Number.isSafeInteger(payload.id)&&payload.id>0)&&typeof payload.expected_updated_at==="string"&&Number.isFinite(Date.parse(payload.expected_updated_at)));
        const partnerProfile=operation==="partner_profile_save"&&allowPartnerProfileWrite===true&&confirm===true&&["55","NFSE"].includes(payload.model)&&Number.isSafeInteger(payload.expected_version)&&payload.expected_version>=0&&validObject(payload.fields)&&Object.keys(payload).length===3;
        const partnerAuthorization=administration&&confirm===true&&(operation==="partner_register"&&payload.confirmed===true&&payload.label==="Union World"&&payload.valid_days===90&&Array.isArray(payload.scopes)&&payload.scopes.length===7&&payload.scopes.every(v=>["read","documents.read","catalog.read","catalog.write","profile.read","profile.write","draft.write"].includes(v))||operation==="partner_revoke"&&UUID.test(payload.id||"")&&Object.keys(payload).length===1);
        const direct=allowDirectEmission===true&&directEmissionWrite(operation,payload,confirm);
        requireThat(direct||nfseReconcile||partnerAuthorization||partnerCatalog||partnerProfile||environment===2&&allowHomologationWrites===true&&!["partner_draft_delete","partner_catalog_save","partner_profile_save","partner_register","partner_revoke","reconcile"].includes(operation)||nfseDraft||nfseIssue||nfsePrep||nfseCancel||goodsPrep||goodsDraft||goodsIssue||goodsEvents||save||deleting, "Escritas fiscais bloqueadas nesta integração");
      }
      if (operation === "prepare_nfse" || operation === "prepare_nfe") requireThat(confirm === true && validPreparationPayload(operation, payload), "Confirmação explícita de preparação obrigatória");
      if (external) {
        requireThat(confirm === true, "Confirmação explícita obrigatória");
        requireThat(typeof payload.id === "string" && UUID.test(payload.id), "UUID do documento inválido");
        if (!UNKEYED.has(operation)) requireThat(typeof key === "string" && UUID.test(key), "Idempotency-Key inválida");
        if (operation === "event" || operation === "cte_event") requireThat(["cancel","correct"].includes(payload.kind), "Evento desconhecido");
      }
      const body = { company, environment, payload };
      if (external && operation !== "process_pending" || operation==="prepare_nfse" || operation==="prepare_nfe" || operation==="partner_profile_save") body.confirm = true;
      return post(EMISSION + "/" + operation, body, { key: external && !UNKEYED.has(operation) ? key : undefined, emission: true, mutation: !read, diagnosticCommercial:operation==="validate"?diagnosticCommercial:undefined });
    },
  });
}

export function isAuthorizedFiscalDocument(detail) {
  // Caller maps the provider detail into this normalized contract only after
  // verifying the exact response schema with the provider.
  return detail?.state === "authorized" && typeof detail.protocol === "string" && detail.protocol.trim().length > 0;
}
