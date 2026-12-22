import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read = path => readFileSync(path,"utf8");
test("driver host uses CRM authentication and bypasses administrative routes",()=>{
 const app=read("src/app/App.tsx");
 assert.ok(app.includes('window.location.hostname === "motorista.unionworld.com.br"'));
 assert.ok(app.includes('if (DRIVER_HOST) return <AuthProvider key="crm" scope="crm"><AdminEntry /></AuthProvider>'));
 assert.ok(app.includes('if (DRIVER_HOST ||'));
 assert.ok(app.includes('<DriverPortal/>'));
 assert.ok(!app.includes('DriverLocationGate'));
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

test("driver installation is an icon-only header action across tabs and hidden in standalone",()=>{
 const portal=read("src/features/field-tracking/presentation/DriverPortal.tsx");
 const shell=read("src/shared/ui/operational/OperationalShell.tsx");
 assert.ok(portal.includes('headerActions={allowed&&dedicatedHost?<DriverInstallButton/>:undefined}'));
 assert.ok(shell.includes('gap-1">{headerActions}{onRefresh'));
 assert.ok(portal.includes('aria-label="Instalar painel" title="Instalar painel"'));
 assert.ok(portal.includes('<Download size={20}/>'));
 assert.ok(portal.includes('if(standalone)return null;'));
 assert.ok(!portal.includes('DriverInstallHint'));
 assert.ok(portal.includes('event.prompt().then(()=>event.userChoice)'));
});


test("exclusive driver role redirects before any CRM dashboard or detached order mounts",()=>{
 const app=read("src/app/App.tsx");
 const entry=app.slice(app.indexOf("function AdminEntry()"));
 assert.match(entry,/role\?\.driver_portal_only === true/);
 assert.match(entry,/driverOnly && !DRIVER_HOST/);
 assert.match(entry,/window\.location\.replace\("https:\/\/motorista\.unionworld\.com\.br\/"\)/);
 assert.ok(entry.indexOf("if (redirectDriver) return")<entry.indexOf("<DetachedWhatsAppOrderPage"));
 assert.ok(entry.indexOf("if (redirectDriver) return")<entry.indexOf("<AdminDashboard"));
 const sql=read("supabase/migrations-archive/20261217203000_driver_default_access.sql");
 assert.match(sql,/driver_portal_only boolean not null default false/);
 assert.match(sql,/true,false,true/);
});
