// Keep the customer-facing text snapshot readable by every existing RPC, PDF
// and client. Exact catalogue labels use one line per choice.
export const NOTE_PREFIX="Observação: ";
export const COMPONENT_SEPARATOR=" — ";
export function uniqueCatalogEntries(entries,kind,{includeInactive=false}={}){
 const map=new Map();
 const priority={generic:0,official:1,company:2};
 for(const entry of entries.filter(e=>e.kind===kind&&(includeInactive||e.is_active))){
  const key=entry.label.trim().toLocaleLowerCase("pt-BR");
  const prev=map.get(key);
  if(!prev||Number(entry.is_active)>Number(prev.is_active)||(entry.is_active===prev.is_active&&priority[entry.source]>priority[prev.source]))map.set(key,entry);
 }
 return [...map.values()].sort((a,b)=>a.label.localeCompare(b.label,"pt-BR"));
}
export function parseTechnicalCatalogText(value,entries,kind){
 const options=uniqueCatalogEntries(entries,kind,{includeInactive:true});
 const components=uniqueCatalogEntries(entries,"component",{includeInactive:true});
 const selected=[],notes=[];
 let inNote=false;
 for(const original of String(value||"").split("\n")){
  if(inNote){notes.push(original);continue;}
  if(original.startsWith(NOTE_PREFIX)){inNote=true;notes.push(original.slice(NOTE_PREFIX.length));continue;}
  const line=original.trim();if(!line)continue;
  const [label,component,...rest]=line.split(COMPONENT_SEPARATOR);
  const item=options.find(x=>x.label===label);
  const valid=kind==="diagnosis"?item&&!component:item&&!rest.length&&
   (component?components.some(x=>x.label===component):!item.requires_component);
  if(valid){if(!selected.includes(line))selected.push(line);}
  else notes.push(original);
 }
 return {selected,note:notes.join("\n")};
}
export function formatTechnicalCatalogText(selected,note){
 const clean=String(note||"");
 return [...new Set(selected),...(clean.trim()?[NOTE_PREFIX+clean]:[])].join("\n");
}
export function appendTechnicalNote(value,note,maxLength=Infinity){
 const lines=String(value||"").split("\n");
 const marker=lines.findIndex(x=>x.startsWith(NOTE_PREFIX));
 const prefix=(marker<0?lines:lines.slice(0,marker)).filter(Boolean).join("\n");
 const base=prefix?prefix+"\n"+NOTE_PREFIX:NOTE_PREFIX;
 if(!String(note||"").trim())return prefix;
 return base.length>=maxLength?String(value||""):base+String(note).slice(0,maxLength-base.length);
}
export function hasTechnicalContent(value){
 return String(value||"").split(NOTE_PREFIX)[0].trim().length>0;
}

export const DIAGNOSIS_PREFIX="Componente: ";
export const ACTION_PREFIX="Ação: ";
function splitSnapshot(value){
 const lines=String(value||"").split("\n");
 const marker=lines.findIndex(line=>line.startsWith(NOTE_PREFIX));
 return {lines:(marker<0?lines:lines.slice(0,marker)).filter(line=>line.trim()),
 note:marker<0?"":[lines[marker].slice(NOTE_PREFIX.length),...lines.slice(marker+1)].join("\n")};
}
export function parseTechnicalPairs(diagnosis,solution){
 const d=splitSnapshot(diagnosis),s=splitSnapshot(solution);
 const pairs=[],oldD=[],oldS=[];
 let invalid=false;
 for(const line of d.lines){
  const [component,defect,...extra]=line.slice(DIAGNOSIS_PREFIX.length).split(COMPONENT_SEPARATOR);
  if(!line.startsWith(DIAGNOSIS_PREFIX)||!component||!defect||extra.length){oldD.push(line);continue;}
  if(pairs.some(p=>p.component===component&&p.defect===defect)){invalid=true;continue;}
  pairs.push({component,defect,action:""});
 }
 for(const line of s.lines){
  const [action,component,defect,...extra]=line.slice(ACTION_PREFIX.length).split(COMPONENT_SEPARATOR);
  const row=line.startsWith(ACTION_PREFIX)&&!extra.length&&pairs.find(p=>p.component===component&&p.defect===defect);
  if(!row||!action||row.action){oldS.push(line);if(line.startsWith(ACTION_PREFIX))invalid=true;continue;}
  row.action=action;
 }
 const relational=d.lines.some(x=>x.startsWith(DIAGNOSIS_PREFIX))||s.lines.some(x=>x.startsWith(ACTION_PREFIX));
 return {pairs,relational,invalid:invalid||(relational&&(oldD.length>0||oldS.length>0)),
 diagnosisNote:[...oldD,d.note].filter(Boolean).join("\n"),solutionNote:[...oldS,s.note].filter(Boolean).join("\n")};
}
export function formatTechnicalPairs(pairs,diagnosisNote="",solutionNote=""){
 return {
 diagnosis:formatTechnicalCatalogText(pairs.map(p=>DIAGNOSIS_PREFIX+p.component+COMPONENT_SEPARATOR+p.defect),diagnosisNote),
 solution:formatTechnicalCatalogText(pairs.filter(p=>p.action).map(p=>ACTION_PREFIX+[p.action,p.component,p.defect].join(COMPONENT_SEPARATOR)),solutionNote)
 };
}
export const displayTechnicalLabel = value => String(value||"").replace(/^Outro: /i,"").trim();
export const normalizeTechnicalLabel = value => displayTechnicalLabel(value).toLocaleLowerCase("pt-BR").replace(/\s+/g," ");
// Require a description of the failure, not an intervention. Keep failure modes
// such as "Troca térmica insuficiente" and "Ajuste incorreto" valid.
export function isTechnicalRepairDescription(value){
 return /^(reparo|troca|substituição|ajuste|atualização|limpeza|ressoldagem|recuperação|reconfiguração|conserto|reaperto)(?:\s+(?:de|da|do|das|dos|na|no|nas|nos|em)\b|$)/i.test(displayTechnicalLabel(value));
}
export function isInvalidTechnicalDefect(defect,action=""){
 const value=normalizeTechnicalLabel(defect);
 return !value||/^(não (especificado|informado|identificado)|sem informação|outros?)$/.test(value)||isTechnicalRepairDescription(defect)||Boolean(action&&value===normalizeTechnicalLabel(action));
}
export function hasValidTechnicalDefects(diagnosis,solution){
 const parsed=parseTechnicalPairs(diagnosis,solution);
 return !parsed.relational||(!parsed.invalid&&parsed.pairs.length>0&&parsed.pairs.every(p=>!isInvalidTechnicalDefect(p.defect,p.action)));
}
/** Read-only presentation; retain the original saved snapshot and notes. */
export function technicalDisplay(diagnosis,solution){
 const parsed=parseTechnicalPairs(diagnosis,solution);
 return {...parsed,pairs:parsed.pairs.map(pair=>({
  component:displayTechnicalLabel(pair.component),
  defect:isInvalidTechnicalDefect(pair.defect,pair.action)?"Não informado":displayTechnicalLabel(pair.defect),
  action:displayTechnicalLabel(pair.action)
 })),notesEqual:Boolean(parsed.diagnosisNote.trim()&&parsed.solutionNote.trim()&&normalizeTechnicalLabel(parsed.diagnosisNote)===normalizeTechnicalLabel(parsed.solutionNote))};
}
export function formatTechnicalDisplayText(diagnosis,solution,{solutionLabel="Solução executada",includeDiagnosis=true}={}){
 const parsed=technicalDisplay(diagnosis,solution);
 if(!parsed.relational||parsed.invalid||!parsed.pairs.length)return {diagnosis,solution};
 const d=parsed.pairs.map(p=>"Componente: "+p.component+"\nDefeito constatado: "+p.defect);
 const s=parsed.pairs.map(p=>"Componente: "+p.component+"\n"+solutionLabel+": "+(p.action||"Não informada"));
 if(parsed.diagnosisNote.trim())d.push("Observação do diagnóstico: "+parsed.diagnosisNote);
 if(parsed.solutionNote.trim()&&(!parsed.notesEqual||!includeDiagnosis))s.push("Observação da solução: "+parsed.solutionNote);
 return {diagnosis:d.join("\n\n"),solution:s.join("\n\n")};
}
export function hasCompleteTechnicalPairs(diagnosis,solution){
 const parsed=parseTechnicalPairs(diagnosis,solution);
 return !parsed.relational||(!parsed.invalid&&parsed.pairs.length>0&&parsed.pairs.every(p=>p.action&&!isInvalidTechnicalDefect(p.defect,p.action)));
}
export function technicalReplacementComponents(solution){
 const components=splitSnapshot(solution).lines.map(line=>(line.startsWith(ACTION_PREFIX)?line.slice(ACTION_PREFIX.length):line).split(COMPONENT_SEPARATOR))
 .filter(([action,component])=>/^(substitui|troca|troquei)/.test(action.replace(/^Outro: /,"").toLocaleLowerCase("pt-BR"))&&component)
 .map(([,component])=>component.toLocaleLowerCase("pt-BR"));
 return [...new Set(components)].sort();
}
export function hasReplacementChange(approved,executed){
 return typeof approved==="string"&&splitSnapshot(executed).lines.some(x=>x.startsWith(ACTION_PREFIX))&&JSON.stringify(technicalReplacementComponents(approved))!==JSON.stringify(technicalReplacementComponents(executed));
}
export function compatibleTechnicalOptions(entries,relations,component="",defect=""){
 const indexed=new Map(entries.filter(e=>e.is_active).map(e=>[e.id,e]));
 const valid=relations.filter(r=>r.is_active&&indexed.has(r.component_id)&&indexed.has(r.diagnosis_id)&&indexed.has(r.solution_id));
 const unique=(rows,key)=>[...new Set(rows.map(r=>indexed.get(r[key]).label))].sort((a,b)=>a.localeCompare(b,"pt-BR"));
 const byComponent=valid.filter(r=>indexed.get(r.component_id).label===component);
 return {components:unique(valid,"component_id"),defects:unique(byComponent,"diagnosis_id").filter(d=>!isInvalidTechnicalDefect(d)),actions:unique(byComponent.filter(r=>indexed.get(r.diagnosis_id).label===defect),"solution_id")};
}

export const OTHER_TECHNICAL_OPTION="__other_technical__";
export const CUSTOM_TECHNICAL_PREFIX="Outro: ";
const otherLabels=new Set(["outro","outros","outra","outras","outro componente","outro diagnóstico","outra solução"]);
export function isCustomTechnicalLabel(value){return String(value||"").startsWith(CUSTOM_TECHNICAL_PREFIX);}
export function isValidCustomTechnicalLabel(value){
 const label=String(value||"").trim();
 return label.length>=2&&label.length<=120&&!/[\r\n]/.test(label)&&!label.includes(COMPONENT_SEPARATOR)&&!/^observação:|^outro:/i.test(label)&&!otherLabels.has(label.toLocaleLowerCase("pt-BR"));
}
export function technicalDropdownOptions(values,current=""){
 const labels=[...new Set(values)].filter(label=>!otherLabels.has(label.toLocaleLowerCase("pt-BR")));
 if(current&&!labels.includes(current))labels.unshift(current);
 return [...labels.map(value=>({value,label:isCustomTechnicalLabel(value)?value.slice(CUSTOM_TECHNICAL_PREFIX.length):value})),{value:OTHER_TECHNICAL_OPTION,label:"Outros",alwaysLast:true}];
}
