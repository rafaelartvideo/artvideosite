export function fiscalDocumentFilters(type,filters={}){
 const bad=()=>{throw Error("INVALID_FILTER")};
 if(!["nfe","nfce","cte","nfse","eventonfe","eventocte"].includes(type)||!filters||typeof filters!=="object"||Array.isArray(filters)||Object.keys(filters).some(k=>!["data_ini","data_fim","ator"].includes(k)))bad();
 const out={};
 const {data_ini:start,data_fim:end,ator}=filters;
 const day=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+"T00:00:00Z"))&&new Date(Date.parse(v+"T00:00:00Z")).toISOString().slice(0,10)===v?Date.parse(v+"T00:00:00Z"):NaN;
 if(start!==undefined||end!==undefined){
  const distance=(day(end)-day(start))/86400000;
  if(!Number.isInteger(distance)||distance<0||distance>365)bad();
  out.data_ini=start;out.data_fim=end;
 }
 const actors={nfe:["EMIT","DEST","AUT","TRANS"],nfce:["EMIT","DEST","AUT","TRANS"],cte:["EMIT","DEST","EXPED","RECEB","REMET","TOMA"],nfse:["PREST","TOMAD"]};
 if(ator!==undefined){if(!actors[type]?.includes(ator))bad();out.ator=ator}
 return out;
}
export function nfePeriodQuery(cnpj,filters,page,limit){
 const normalized=fiscalDocumentFilters("nfe",filters);
 if(!/^\d{14}$/.test(cnpj)||!normalized.ator||!normalized.data_ini||!normalized.data_fim||!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>100||(page-1)*limit>100000)throw Error("INVALID_FILTER");
 return {cnpj,...normalized,pagina:page,limite:limit};
}
export function projectNfePeriodPage(raw,query){
 const fail=()=>{throw Error("FISCAL_PAGE_INVALID")};
 const p=raw?.paginacao,f=raw?.filtros;
 if(!Array.isArray(raw?.data)||raw.data.length>query.limite||!p||p.pagina!==query.pagina||p.limite!==query.limite||p.quantidade!==raw.data.length||typeof p.tem_mais!=="boolean"||p.tem_mais&&(p.proxima_pagina!==query.pagina+1||!raw.data.length)||!p.tem_mais&&p.proxima_pagina!==null||!f||Object.entries(query).filter(([k])=>!["pagina","limite"].includes(k)).some(([k,v])=>f[k]!==v)||f.situacao!=="autorizadas_nao_canceladas")fail();
 const rows=raw.data.map(d=>{
  if(!Number.isSafeInteger(d?.id)||d.id<=0||typeof d.chave!=="string"||!/^\d{44}$/.test(d.chave)||d.chave.slice(20,22)!=="55")fail();
  const text=(v,max)=>typeof v==="string"?v.slice(0,max):Number.isSafeInteger(v)?String(v):null;
  return {id:d.id,key:d.chave,number:text(d.numero,40),series:text(d.serie,20),date:text(d.data,40),amount:text(d.valor,40),issuer:text(d.emissor,200),recipient:text(d.destinatario,200),status:text(d.status,60)};
 });
 return {documents:rows,page:p.pagina,limit:p.limite,hasMore:p.tem_mais,nextPage:p.proxima_pagina,scope:"stored_authorized_non_cancelled"};
}
