// Regras de um formulário fiscal guiado, usadas pela tela do CRM e pelo servidor.
// A definição é declarativa: etapas, campos, opções e condições de exibição.
export const RATE_PATTERN=/^(0|[1-9]\d{0,12})(\.\d{1,4})?$/;
const unsafeText=/[\p{Cc}\p{Cf}]|https?:\/\/|-----BEGIN|\bBearer\s+|\b(?:token|senha|secret|password|private_key|csc)\s*[:=]/iu;
const text=v=>typeof v==="string"?v.trim():"";

/** Valores auxiliares (ex.: operação interestadual) calculados a partir das respostas. */
export function deriveValues(definition,values){
  const all={...values};
  for(const rule of definition?.derived??[]){
    const inSet=Object.entries(rule.all??{}).every(([k,allowed])=>allowed.includes(text(values[k])));
    const prefixed=Object.entries(rule.startsWith??{}).every(([k,prefixes])=>prefixes.some(p=>text(values[k]).startsWith(p)));
    const filled=rule.filled===undefined||!!text(values[rule.filled]);
  all[rule.name]=inSet&&prefixed&&filled?"1":"";
  }
  return all;
}
export function isFieldVisible(field,derived){
  return Object.entries(field.when??{}).every(([k,allowed])=>allowed.includes(text(derived[k])));
}
export function visibleFields(definition,values){
  const derived=deriveValues(definition,values);
  return (definition?.fields??[]).filter(f=>isFieldVisible(f,derived));
}
export function fieldOptions(field,values){
  if(field.optionsBy)return field.optionsBy.map[text(values[field.optionsBy.field])]??field.optionsBy.fallback??{};
  return field.options??{};
}
export function normalizeRate(value){return text(value).replace(",",".");}

/** Retorna {campo: mensagem}. Vazio quando o formulário está válido. */
export function validateGuidedForm(definition,values,{today,step}={}){
  const errors={};
  for(const field of visibleFields(definition,values)){
    if(step!==undefined&&field.step!==step)continue;
    if(field.type==="checkbox"){if(values[field.name]!==true)errors[field.name]="Confirme este item.";continue;}
    const raw=values[field.name];
    if(raw!==undefined&&raw!==null&&typeof raw!=="string"){errors[field.name]="Valor inválido.";continue;}
    const value=text(raw);
    if(!value){if(field.required)errors[field.name]="Preencha este campo.";continue;}
    if(value.length>(field.maxLength??240)||unsafeText.test(value)){errors[field.name]="Confira o texto informado.";continue;}
    if(field.minLength&&value.length<field.minLength){errors[field.name]="Use pelo menos "+field.minLength+" caracteres.";continue;}
    if(field.type==="select"){if(!Object.hasOwn(fieldOptions(field,values),value))errors[field.name]="Selecione uma opção da lista.";continue;}
    if(field.type==="rate"){const n=normalizeRate(value);if(!RATE_PATTERN.test(n)||Number(n)>100)errors[field.name]="Informe um percentual válido. Use 0 quando não se aplicar.";continue;}
    if(field.type==="date"){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value))errors[field.name]="Informe uma data válida.";
      else if(today&&field.notBeforeToday&&value<today)errors[field.name]="A data já passou. Informe a nova vigência.";
      else if(today&&field.notAfterToday&&value>today)errors[field.name]="A vigência ainda não começou.";
      continue;
    }
    if(field.pattern&&!new RegExp(field.pattern).test(value)){errors[field.name]="Formato inválido.";continue;}
    if(field.max!==undefined&&Number(value)>field.max)errors[field.name]="O valor máximo é "+field.max+".";
  }
  return errors;
}

/** Valores iniciais: o que o provedor tem salvo; confirmações sempre começam desmarcadas. */
export function initialFormValues(definition,saved={}){
  const values={};
  for(const field of definition?.fields??[]){
    if(field.type==="checkbox"){values[field.name]=false;continue;}
    const v=saved[field.name];
    values[field.name]=typeof v==="string"?v:typeof v==="number"&&Number.isFinite(v)?String(v):"";
  }
  return values;
}
