-- Somente dados sintéticos; tudo é desfeito no final.
\set ON_ERROR_STOP on
begin;
-- Falha só é aceita quando é exatamente a recusa de identidade de entrada.
create function pg_temp.ingress_refused(o uuid,d jsonb,label text) returns void language plpgsql as $$
begin
 begin
  perform public.pbx_save_universal_telephony(o,1,jsonb_set(d,'{routing_enabled}','true'));
  raise exception 'Accepted: %',label;
 exception when check_violation then
  if sqlerrm<>'Inbound identity admission unavailable' then raise exception '% refused for another reason: %',label,sqlerrm; end if;
 end;
end;$$;
do $$
declare f private.pbx_legacy_test_fixture%rowtype; d jsonb; pool jsonb:='[]'; result jsonb; obs jsonb; scope text; sid uuid; rows integer;
 provider uuid:=gen_random_uuid(); contract uuid:=gen_random_uuid(); conn uuid:=gen_random_uuid(); trunk uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 peer_conn uuid:=gen_random_uuid(); peer_doc jsonb; assigned_employee uuid; fvx uuid; op jsonb; net constant cidr:='208.89.105.205/32';
begin
 select * into strict f from private.pbx_legacy_test_fixture;
 select id into strict fvx from private.pbx_sip_operators where name='FVX' and status='homologated' and shared_signaling and host='sip2.fvx.com.br';
 if (select options->>'did_source' from private.pbx_sip_operators where id=fvx)<>'registered_account' then raise exception 'FVX seed incomplete'; end if;
 insert into public.employees(organization_id,profile_id,full_name,cpf,function_name,is_active)
 values(f.other_org,f.actor,'Operator fixture','00000000000','fixture',true) returning id into assigned_employee;
 update public.pbx_extensions set employee_id=assigned_employee where id=f.ext;
 perform set_config('request.jwt.claim.sub',f.actor::text,true);

 -- Catálogo: empresa só enxerga homologadas e não grava; a plataforma grava com revisão e auditoria.
 execute 'set local role authenticated';
 result=public.pbx_list_sip_operators(f.other_org);
 if result->'platform_admin'<>'false' or jsonb_array_length(result->'operators')<>1 or result->'shared_signaling_ready'<>'false' then raise exception 'Tenant catalog view: %',result; end if;
 op='{"name":"Sintetica","host":"sip.example.com","port":5060,"transport":"udp","auth_mode":"registration","signaling_cidrs":["192.0.2.10/32"],"options":{},"shared_signaling":false,"status":"draft"}';
 begin perform public.pbx_save_sip_operator(null,0,op); raise exception 'Tenant wrote the catalog'; exception when insufficient_privilege then null; end;
 execute 'reset role';
 if has_table_privilege('authenticated','private.pbx_sip_operators','SELECT') or has_function_privilege('anon','public.pbx_list_sip_operators(uuid)','EXECUTE') then raise exception 'Catalog privilege leak'; end if;
 perform set_config('test.platform_admin','on',true);
 begin perform public.pbx_save_sip_operator(null,0,jsonb_set(op,'{signaling_cidrs}','["0.0.0.0/0"]')); raise exception 'Open network accepted'; exception when check_violation then null; end;
 begin perform public.pbx_save_sip_operator(null,0,jsonb_set(op,'{signaling_cidrs}','["10.0.0.0/8"]')); raise exception 'Broad network accepted'; exception when check_violation then null; end;
 begin perform public.pbx_save_sip_operator(null,0,op||'{"auth_mode":"ip","shared_signaling":true}'); raise exception 'Shared IP authentication accepted'; exception when check_violation then null; end;
 begin perform public.pbx_save_sip_operator(null,0,op||'{"password":"x"}'); raise exception 'Unknown key accepted'; exception when check_violation then null; end;
 begin perform public.pbx_save_sip_operator(null,0,jsonb_set(op,'{options}','{"context":"from-internal"}')); raise exception 'Unsafe option accepted'; exception when check_violation then null; end;
 begin perform public.pbx_save_sip_operator(null,0,jsonb_set(op,'{name}','"fvx"')); raise exception 'Duplicate name accepted'; exception when unique_violation then null; end;
 result=public.pbx_save_sip_operator(null,0,op);
 if result->>'status'<>'draft' then raise exception 'Draft not saved'; end if;
 begin perform public.pbx_save_sip_operator((result->>'id')::uuid,9,op); raise exception 'Stale operator accepted'; exception when serialization_failure then null; end;
 perform public.pbx_save_sip_operator((result->>'id')::uuid,1,jsonb_set(op,'{status}','"homologated"'));
 if (select count(*) from private.pbx_sip_operator_audit where operator_id=(result->>'id')::uuid)<>2 then raise exception 'Operator audit missing'; end if;
 perform set_config('test.platform_admin','off',true);

 -- Empresa A (f.org) já ativa: conta por registro que reserva o IP da FVX.
 peer_doc=jsonb_build_object('connections',jsonb_build_array(jsonb_build_object('id',peer_conn,'auth_mode','registration','host','sip2.fvx.com.br','port',5060,'transport','udp')));
 insert into private.pbx_universal_configs(organization_id,agent_id,revision,document) select f.org,a.id,1,peer_doc from public.pbx_agents a where a.organization_id=f.org limit 1;
 get diagnostics rows=row_count; if rows<>1 then raise exception 'Peer fixture missing'; end if;
 insert into private.pbx_universal_ingress_claims(connection_id,organization_id,network) values(peer_conn,f.org,net);

 -- Empresa B (f.other_org) prepara a mesma operadora, outra conta.
 foreach scope in array array['organization','provider','contract','connection','trunk','group'] loop
  sid=case scope when 'organization' then f.other_org when 'provider' then provider when 'contract' then contract when 'connection' then conn when 'trunk' then trunk else grp end;
  pool=pool||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'scope',scope,'scope_id',sid,'mode','shared','shared_limit',2,'inbound_limit',null,'outbound_limit',null,'confidence','contract'));
 end loop;
 d=jsonb_build_object('schema_version',1,'routing_enabled',false,
 'providers',jsonb_build_array(jsonb_build_object('id',provider,'name','FVX','enabled',true,'options','{"did_source":"registered_account"}'::jsonb)),
 'contracts',jsonb_build_array(jsonb_build_object('id',contract,'provider_id',provider,'name','Contract','enabled',true)),
 'connections',jsonb_build_array(jsonb_build_object('id',conn,'provider_id',provider,'contract_id',contract,'name','Account','auth_mode','registration','host','sip2.fvx.com.br','port',5060,'transport','udp','username','CompanyB','realm','*','inbound_cidrs','["208.89.105.205/32"]'::jsonb,'enabled',true,'inbound_enabled',true,'outbound_enabled',true)),
 'trunks',jsonb_build_array(jsonb_build_object('id',trunk,'name','Logical','connection_ids',jsonb_build_array(conn),'enabled',true)),
 'capacity_pools',pool,
 'dids',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'connection_id',conn,'number','+5511999999999','destination_kind','extension','destination_id',f.ext,'enabled',true)),
 'groups',jsonb_build_array(jsonb_build_object('id',grp,'name','Sales','strategy','priority','members',jsonb_build_array(jsonb_build_object('connection_id',conn,'trunk_id',trunk,'priority',1)),'extension_ids',jsonb_build_array(f.ext),'enabled',true)),
 'outbound_routes','[]'::jsonb);
 begin perform public.pbx_save_universal_telephony(f.other_org,0,jsonb_set(d,'{connections,0,inbound_cidrs}','["208.89.0.0/16"]')); raise exception 'Broad inbound network saved'; exception when check_violation then null; end;
 perform public.pbx_save_universal_telephony(f.other_org,0,d,jsonb_build_object(conn,'SYNTHETIC-operator-123'));
 update public.pbx_agents set protocol_version=3,profile_id=f.other_org,profile_context='uwi-'||replace(f.other_org::text,'-',''),capability_seen_at=now(),last_sequence=900 where id=f.other_agent;
 if not public.pbx_admit_universal_telephony_poll(f.other_agent,900,'["universal_telephony_v1"]') then raise exception 'Admission failed'; end if;
 perform public.pbx_poll_universal_telephony(f.other_agent);
 obs=jsonb_build_object('ready',true,'active_legs',0,'legacy_coverage',true,'connections',jsonb_build_array(jsonb_build_object('connection_id',conn,'state','disabled','used',0,'inbound_used',0,'outbound_used',0,'available',null,'checked_at',now())));
 perform public.pbx_report_universal_telephony(f.other_agent,1,'applied',obs,repeat('a',64));
 update private.pbx_legacy_trunk_controls set host='legacy.example.com',username='LegacyA',status='applied',observed_enabled=true where id=f.trunk;
 if not private.pbx_universal_can_activate(f.other_org,d) then raise exception 'Fixture cannot activate'; end if;

 -- 1) Central sem a proteção instalada: continua bloqueado, como hoje.
 perform pg_temp.ingress_refused(f.other_org,d,'Shared IP without central guard');
 update public.pbx_agents set last_sequence=901 where id=f.other_agent;
 if not public.pbx_admit_universal_telephony_poll(f.other_agent,901,'["universal_telephony_v1","universal_shared_signaling_v1"]') then raise exception 'Guarded admission failed'; end if;
 perform set_config('request.jwt.claim.sub',f.actor::text,true);
 if public.pbx_list_sip_operators(f.other_org)->'shared_signaling_ready'<>'true' then raise exception 'Guard not reported'; end if;

 -- 2) Operadora sem suporte confirmado, ou desativada: bloqueado.
 update private.pbx_sip_operators set shared_signaling=false where id=fvx;
 perform pg_temp.ingress_refused(f.other_org,d,'Unconfirmed operator shared');
 update private.pbx_sip_operators set shared_signaling=true,status='disabled' where id=fvx;
 perform pg_temp.ingress_refused(f.other_org,d,'Disabled operator shared');
 update private.pbx_sip_operators set status='homologated' where id=fvx;

 -- 3) A outra empresa identificada só por IP: bloqueado.
 update private.pbx_universal_configs set document=jsonb_set(peer_doc,'{connections,0,auth_mode}','"ip"') where organization_id=f.org;
 perform pg_temp.ingress_refused(f.other_org,d,'Shared with IP-only peer');
 update private.pbx_universal_configs set document=jsonb_set(peer_doc,'{connections,0,host}','"other.example.com"') where organization_id=f.org;
 perform pg_temp.ingress_refused(f.other_org,d,'Shared across servers');
 update private.pbx_universal_configs set document=jsonb_set(peer_doc,'{connections,0,port}','5061') where organization_id=f.org;
 perform pg_temp.ingress_refused(f.other_org,d,'Shared across ports');
 update private.pbx_universal_configs set document=jsonb_set(peer_doc,'{connections,0,transport}','"tls"') where organization_id=f.org;
 perform pg_temp.ingress_refused(f.other_org,d,'Shared across transports');
 update private.pbx_universal_configs set document=peer_doc where organization_id=f.org;

 -- 4) Esta empresa identificada só por IP: a regra nunca se aplica.
 if private.pbx_shared_signaling_allowed(f.other_org,f.other_agent,(d->'connections'->0)||'{"auth_mode":"ip"}',net,f.org,peer_conn,net) then raise exception 'IP authentication shared'; end if;
 if private.pbx_shared_signaling_allowed(f.other_org,f.other_agent,d->'connections'->0,'198.51.100.1/32',f.org,peer_conn,'198.51.100.1/32') then raise exception 'Unpublished network shared'; end if;

 -- 5) Todas as condições: ativa, com cada conta reservada individualmente.
 perform public.pbx_save_universal_telephony(f.other_org,1,jsonb_set(d,'{routing_enabled}','true'));
 if (select count(distinct organization_id) from private.pbx_universal_ingress_claims where network=net)<>2 then raise exception 'Shared claim missing'; end if;
 if not exists(select 1 from private.pbx_universal_claims where connection_id=conn and username='companyb') then raise exception 'Account identity missing'; end if;

 -- Rede larga herdada de um documento antigo nunca impede desligar o roteamento.
 update private.pbx_universal_configs set document=jsonb_set(document,'{connections,0,inbound_cidrs}','["208.89.0.0/16"]') where organization_id=f.other_org;
 perform public.pbx_save_universal_telephony(f.other_org,2,(select jsonb_set(document,'{routing_enabled}','false') from private.pbx_universal_configs where organization_id=f.other_org));
 if (select document->>'routing_enabled' from private.pbx_universal_configs where organization_id=f.other_org)<>'false' then raise exception 'Routing not disabled'; end if;

 -- Evidência: só chamada atendida da própria empresa e conta.
 if public.pbx_sip_connection_evidence(f.other_org)<>'[]'::jsonb then raise exception 'Invented call evidence'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 begin perform public.pbx_sip_connection_evidence(f.other_org); raise exception 'Foreign evidence read'; exception when insufficient_privilege then null; end;
 begin perform public.pbx_list_sip_operators(f.other_org); raise exception 'Foreign catalog read'; exception when insufficient_privilege then null; end;
 raise notice 'SIP operator catalog and restricted shared signaling tests passed';
end;$$;
rollback;
