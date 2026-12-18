import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=p=>readFileSync(new URL("../../../../"+p,import.meta.url),"utf8");
const luminance=hex=>{const [r,g,b]=hex.match(/\w\w/g).map(s=>parseInt(s,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b;};
const contrast=(a,b)=>(Math.max(luminance(a),luminance(b))+.05)/(Math.min(luminance(a),luminance(b))+.05);
test("dark controls have visible boundaries and selected text",()=>{
 const css=read("src/styles/index.css");
 const darkToken=name=>{
  const values=[...css.matchAll(new RegExp("--"+name+": #([0-9a-fA-F]{6})(?:;|\\s)","g"))];
  assert.ok(values.length,name+" must define a concrete dark-theme color");
  return values.at(-1)[1];
 };
 const field=darkToken("admin-field-border");
 const border=darkToken("admin-selected-border");
 const surface=darkToken("admin-selected-surface");
 const text=darkToken("admin-selected-text");
 assert.equal(field,darkToken("admin-button-border"),"neutral field and button outlines must match");
 assert.ok(contrast(field,"131d2f")>1,"neutral outline must differ from its background");
 assert.ok(contrast(border,surface)>=3,"selected outline must have visible contrast");
 assert.ok(contrast(text,surface)>=4.5,"selected label must be readable");
 assert.match(css,/\.admin-filter-control/);
 assert.match(css,/\.admin-segment-control/);
 assert.match(css,/\[aria-pressed="true"\]/);
 assert.match(css,/\[aria-selected="true"\]/);
 assert.match(css,/\[data-admin-dialog-content="true"\]/);
 assert.match(css,/outline-color: var\(--admin-field-focus\)/);
});
test("shared components and PABX use consistent controls",()=>{
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const form=read("src/shared/ui/admin/AdminFormControls.tsx");
 const tabs=read("src/shared/ui/admin/AdminSubsectionTabs.tsx");
 const pbx=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 assert.match(layout,/sm: "min-h-9/);
 assert.match(layout,/md: "min-h-10/);
 assert.match(layout,/lg: "min-h-11/);
 assert.match(layout,/admin-segment-control/);
 assert.match(form,/h-auto min-h-10 cursor-default/);
 assert.match(tabs,/admin-subsection-tab/);
 assert.match(pbx,/className="admin-filter-control"/);
});

test("pause palette stays legible and distinct from delete in light and dark themes",()=>{
 const css=read("src/styles/index.css");
 const token=name=>[...css.matchAll(new RegExp("--"+name+": #([0-9a-fA-F]{6})(?:;|\\s)","g"))].map(m=>m[1]);
 const text=token("admin-deactivate-text"),surface=token("admin-deactivate-surface"),hover=token("admin-deactivate-hover"),border=token("admin-deactivate-border"),hoverBorder=token("admin-deactivate-border-hover");
 assert.equal(text.length,2);
 for(let i=0;i<2;i++){
  assert.ok(contrast(text[i],surface[i])>=4.5);
  assert.ok(contrast(text[i],hover[i])>=4.5);
  assert.ok(contrast(border[i],surface[i])>=2);
  assert.ok(contrast(hoverBorder[i],hover[i])>=2);
  assert.notEqual(border[i],token("admin-button-red-border")[i]);
 }
 const active=read("src/shared/ui/admin/AdminActiveStateButton.tsx");
 assert.match(active,/variant=\{active \? "warning" : "success"\}/);
 assert.doesNotMatch(active,/text-red|border-red|bg-red/);
});


test("shared buttons render pause separately from delete, edit and activation",async()=>{
 const {build}=await import("esbuild");
 const {outputFiles}=await build({stdin:{contents:`import React from "react";
 import {renderToStaticMarkup} from "react-dom/server";
 import {AdminButton,AdminIconButton} from "./src/shared/ui/admin/AdminLayout";
 import {AdminActiveStateButton} from "./src/shared/ui/admin/AdminActiveStateButton";
 import {Trash2,Pause,Power} from "lucide-react";
 export const markup={
  deactivate:renderToStaticMarkup(React.createElement(AdminActiveStateButton,{active:true,entityLabel:"tipo"})),
  activate:renderToStaticMarkup(React.createElement(AdminActiveStateButton,{active:false})),
  remove:renderToStaticMarkup(React.createElement(AdminIconButton,{variant:"danger",ariaLabel:"Excluir tipo"},React.createElement(Trash2))),
  pause:renderToStaticMarkup(React.createElement(AdminIconButton,{ariaLabel:"Pausar gravação"},React.createElement(Pause))),
  textPause:renderToStaticMarkup(React.createElement(AdminButton,{variant:"secondary"},React.createElement(Power)," Desativar")),
  toggle:renderToStaticMarkup(React.createElement(AdminButton,{variant:"tertiary","aria-pressed":true,ariaLabel:"Desativar modo sem aparelho"},"Desativar")),
  edit:renderToStaticMarkup(React.createElement(AdminButton,{variant:"tertiary"},"Editar")),
  create:renderToStaticMarkup(React.createElement(AdminButton,{},"Novo")),
 };`,resolveDir:process.cwd(),loader:"tsx"},alias:{"@":process.cwd()+"/src"},bundle:true,format:"esm",platform:"node",jsx:"automatic",write:false,banner:{js:'import {createRequire} from "node:module";const require=createRequire(process.cwd()+"/package.json");'}});
 const {markup}=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
 assert.match(markup.deactivate,/data-admin-icon-button-variant="warning"/);assert.match(markup.deactivate,/data-admin-state-action="deactivate"/);
 assert.match(markup.activate,/data-admin-icon-button-variant="success"/);
 assert.match(markup.remove,/data-admin-icon-button-variant="danger"/);assert.doesNotMatch(markup.remove,/data-admin-state-action/);
 assert.match(markup.pause,/data-admin-icon-button-variant="warning"/);assert.match(markup.pause,/aria-label="Pausar gravação"/);
 assert.match(markup.textPause,/data-admin-button-variant="warning"/);assert.match(markup.textPause,/data-admin-state-action="deactivate"/);
 assert.match(markup.toggle,/data-admin-button-variant="tertiary"/);assert.doesNotMatch(markup.toggle,/data-admin-state-action/);
 assert.match(markup.edit,/data-admin-button-variant="tertiary"/);
 assert.match(markup.create,/data-admin-button-variant="primary"/);
});
