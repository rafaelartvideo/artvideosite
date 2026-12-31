import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = new PGlite();
const art = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
try {
 await db.exec(`
 create role anon; create role authenticated; create schema private;
 create table organizations(id uuid primary key, slug text);
 create table logistics_shifts(id uuid primary key, organization_id uuid, started_at timestamptz, ended_at timestamptz, start_pending boolean not null default false, cancel_reason text);
 create table service_orders(id uuid primary key,organization_id uuid,is_solved boolean not null default false,cancelled_at timestamptz,completed_at timestamptz,equipment_provisional_fields text[] not null default '{}',equipment_received_at timestamptz, exit_kind text);
 create table logistics_jobs(id uuid primary key,organization_id uuid,order_id uuid,shift_id uuid,kind text,status text,assigned_at timestamptz);
 create table logistics_displacements(job_id uuid,organization_id uuid,shift_id uuid);
 create table service_order_quote_proposals(organization_id uuid,service_order_id uuid,status text,applied_at timestamptz);
 create table private.order_logistics_counter_receipts(organization_id uuid,service_order_id uuid);
 create function private.active_order_exit_kind(uuid,uuid) returns text language sql stable as $$select exit_kind from public.service_orders where organization_id=$1 and id=$2$$;
 insert into organizations values ('${art}','artvideo'), ('${other}','other');
 insert into logistics_shifts(id,organization_id,started_at) values ('${id(10)}','${art}',now()),('${id(11)}','${other}',now()),('${id(12)}','${art}',now());
 update logistics_shifts set ended_at=now() where id='${id(12)}';
 `);
 const migration=await readFile(new URL('../migrations/20261231212705_logistics_assigned_delivery_override.sql',import.meta.url),'utf8');
 await db.exec(migration);
 await db.exec(`create trigger lifecycle before insert or update on logistics_jobs for each row execute function private.guard_logistics_order_lifecycle(); create trigger displacement before insert on logistics_displacements for each row execute function private.guard_logistics_displacement_order();`);
 const released=async(org,order)=>(await db.query('select private.order_released_for_delivery($1,$2) as allowed',[org,id(order)])).rows[0].allowed;
 const setup=async(n,org,shift,opt={})=>{
  await db.query('insert into service_orders(id,organization_id,is_solved,exit_kind,equipment_provisional_fields,cancelled_at,completed_at) values ($1,$2,$3,$4,$5,$6,$7)',[id(n),org,opt.solved??false,opt.exit??null,opt.provisional?['receipt']:[],opt.cancelled?new Date():null,opt.completed?new Date():null]);
  if(opt.cancelled||opt.completed) return;
  await db.query('insert into logistics_jobs values ($1,$2,$3,$4,$5,$6,$7)',[id(n+100),org,id(n),shift==null?null:id(shift),opt.kind??'delivery',opt.status??'assigned',opt.unassigned?null:new Date()]);
 };
 const move=(n,org,shift)=>db.query('insert into logistics_displacements values ($1,$2,$3)',[id(n+100),org,id(shift)]);
 const advance=(n,status)=>db.query('update logistics_jobs set status=$1 where id=$2',[status,id(n+100)]);
 await setup(20,art,10);
 assert.equal(await released(art,20),true);
 await move(20,art,10); await advance(20,'loaded'); await advance(20,'arrived'); await advance(20,'delivered');
 assert.equal((await db.query('select is_solved from service_orders where id=$1',[id(20)])).rows[0].is_solved,false);
 for(const [n,org,shift,opt] of [[21,other,11,{}],[22,art,12,{}],[23,art,10,{exit:'disposal'}],[24,art,10,{provisional:true}],[25,art,10,{unassigned:true}],[26,art,null,{}],[27,art,10,{status:'requested'}]]) {
  await setup(n,org,shift,opt);
  assert.equal(await released(org,n),false,'não liberar '+n);
  if(shift!==null) await assert.rejects(move(n,org,shift));
  await assert.rejects(advance(n,'arrived'));
 }
 await setup(28,other,11,{solved:true}); assert.equal(await released(other,28),true); await move(28,other,11); await advance(28,'delivered');
 await setup(29,art,10); await db.query('update service_orders set cancelled_at=now() where id=$1',[id(29)]); assert.equal(await released(art,29),false); await assert.rejects(move(29,art,10)); await assert.rejects(advance(29,'arrived'));
 await setup(30,art,10); await db.exec('delete from private.logistics_delivery_assignment_override'); assert.equal(await released(art,30),false); await assert.rejects(move(30,art,10)); await assert.rejects(advance(30,'arrived'));
 console.log('OK: entrega atribuída, isolamento, jornada encerrada, descarte, recebimento pendente, cancelamento, sem atribuição, regra anterior e reversão.');
} finally { await db.close(); }
