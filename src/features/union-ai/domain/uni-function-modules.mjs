// Compila os módulos da Edge Function para uso nos testes, resolvendo os imports relativos entre eles.
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const ROOT="supabase/functions/union-ai-text/";
const cache=new Map();
export function functionModuleUrl(file){
 if(!cache.has(file))cache.set(file,(async()=>{
  let code=(await transformWithEsbuild(readFileSync(ROOT+file,"utf8"),file,{loader:"ts"})).code;
  for(const [,name] of code.matchAll(/from "\.\/([\w-]+\.ts)"/g))code=code.replaceAll('"./'+name+'"',JSON.stringify(await functionModuleUrl(name)));
  return "data:text/javascript;base64,"+Buffer.from(code).toString("base64");
 })());
 return cache.get(file);
}
export const functionModule=async file=>import(await functionModuleUrl(file));
