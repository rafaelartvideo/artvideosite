-- Deliberately do not grant new permissions to roles automatically.
insert into public.permissions(key,label,description,module_name,sort_order) values
('fiscal.order_documents.print','Imprimir nota fiscal da OS','Imprimir PDF de nota fiscal autorizada vinculada a uma OS acessível, sem acesso à emissão fiscal','Fiscal',5350),
('fiscal.order_documents.send','Enviar nota fiscal da OS','Enviar PDF de nota fiscal autorizada vinculada a uma OS acessível pelo WhatsApp, sem acesso à emissão fiscal','Fiscal',5351)
on conflict(key) do update set label=excluded.label,description=excluded.description,module_name=excluded.module_name,sort_order=excluded.sort_order;
