// No private API responses, credentials, evidence or operations are cached.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate" || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Motorista — sem conexão</title><body style="font:16px system-ui;padding:24px"><h1>Sem conexão</h1><p>Reconecte para acessar as operações. O Traccar Client continua independente deste painel e pode armazenar as posições enquanto estiver offline, se estiver configurado para isso.</p><a href="/">Tentar novamente</a></body></html>',
    {status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}}
  )));
});
