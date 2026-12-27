import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const source=readFileSync("src/features/orders/domain/warranty-a4-layout.ts","utf8");
const {code}=await transformWithEsbuild(source,"warranty-a4-layout.ts",{loader:"ts",format:"esm"});
const {warrantyA4CanvasFit}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
test("rodapé de 75 pixels da OS 662 cabe na mesma página A4",()=>{
 const width=1191,height=1684+75,ratio=297/210;
 const result=warrantyA4CanvasFit(width,height,ratio);
 assert.ok(result);
 assert.ok(result.height<Math.floor(width*ratio));
 assert.equal(result.drawHeight,result.height);
 assert.ok(result.drawWidth<width);
 assert.ok(Math.abs(result.drawWidth/width-result.drawHeight/height)<.002);
 assert.ok(result.x>0);
});
test("documento normal não cresce e termos excepcionalmente longos não são cortados",()=>{
 assert.equal(warrantyA4CanvasFit(1191,1650,297/210).drawHeight,1650);
 assert.equal(warrantyA4CanvasFit(1191,2300,297/210),null);
 assert.equal(warrantyA4CanvasFit(0,1650,297/210),null);
});
test("impressão e PDF usam ajuste de altura com fallback para conteúdo longo",()=>{
 const print=readFileSync("src/features/orders/application/order-warranty.ts","utf8");
 assert.match(print,/warrantyA4CanvasFit\(canvas.width,canvas.height,ratio\)/);
 assert.match(print,/\.from\(sheet,"canvas"\)\.outputPdf\("blob"\)/);
 assert.match(print,/context.drawImage\(canvas,fit.x,0,fit.drawWidth,fit.drawHeight\)/);
 assert.match(print,/zoom:var\(--certificate-print-scale,1\)/);
 assert.match(print,/printablePage.classList.add\("certificate-overflow"\)/);
});
