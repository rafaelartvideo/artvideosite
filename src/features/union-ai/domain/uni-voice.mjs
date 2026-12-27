// Escolha de voz e formato de gravação. Voz local primeiro: não envia o texto a terceiros.
export function pickVoice(voices){
 const list=Array.from(voices||[]),lang=v=>String(v.lang||"").toLowerCase().replace("_","-");
 return list.find(v=>v.localService&&lang(v)==="pt-br")||list.find(v=>v.localService&&lang(v).startsWith("pt"))||list.find(v=>lang(v)==="pt-br")||list.find(v=>lang(v).startsWith("pt"))||null;
}
export function recordingMime(isSupported){
 return ["audio/webm;codecs=opus","audio/webm","audio/mp4","audio/ogg;codecs=opus"].find(type=>isSupported(type))||"";
}
export const MAX_RECORDING_MS=60_000;
