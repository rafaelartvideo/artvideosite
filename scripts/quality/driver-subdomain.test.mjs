import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read = path => readFileSync(path,"utf8");
test("driver host uses CRM authentication and bypasses administrative routes",()=>{
 const app=read("src/app/App.tsx");
 assert.ok(app.includes('window.location.hostname === "motorista.unionworld.com.br"'));
 assert.ok(app.includes('if (DRIVER_HOST) return <AuthProvider key="crm" scope="crm"><AdminEntry /></AuthProvider>'));
 assert.ok(app.includes('if (DRIVER_HOST ||'));
 assert.ok(app.includes('<DriverPortal/><DriverLocationGate/>'));
 const apache=read("public/.htaccess");
 assert.ok(apache.includes('RewriteRule ^ - [R=404,L]'));
 assert.ok(apache.indexOf('RewriteRule ^ - [R=404,L]')<apache.indexOf('RewriteRule ^ index.html [L]'));
});
test("driver has independent install identity without changing old PWA",()=>{
 const manifest=JSON.parse(read("public/motorista-app.webmanifest"));
 const legacy=JSON.parse(read("public/motorista.webmanifest"));
 assert.equal(manifest.start_url,"/");
 assert.equal(manifest.scope,"/");
 assert.equal(legacy.start_url,"/admin/motorista");
 assert.ok(read("index.html").includes("/motorista-app.webmanifest"));
 assert.ok(read("src/main.tsx").includes('navigator.serviceWorker.register("/motorista-sw.js"'));
 assert.ok(!read("public/motorista-sw.js").includes("caches.open"));
});

test("driver host allows existing certificate validation files before HTTPS",()=>{
 const apache=read("public/.htaccess");
 assert.ok(apache.includes("acme-challenge|pki-validation"));
 assert.ok(apache.indexOf("acme-challenge|pki-validation")<apache.indexOf("RewriteCond %{HTTPS} !=on"));
});
