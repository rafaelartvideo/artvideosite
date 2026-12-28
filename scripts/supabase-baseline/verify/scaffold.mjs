import { pathToFileURL } from "node:url";
// Réplica mínima da plataforma Supabase para testes isolados (não é o schema real da plataforma).
export const ROLES = ["anon","authenticated","authenticator","cli_login_postgres","dashboard_user","pgbouncer","service_role","supabase_admin","supabase_auth_admin","supabase_etl_admin","supabase_functions_admin","supabase_privileged_role","supabase_read_only_user","supabase_realtime_admin","supabase_replication_admin","supabase_storage_admin"];
export const UNSUPPORTED_EXT = ["pg_cron","pg_net","pg_stat_statements","supabase_vault"];
export async function scaffold(db) {
  await db.exec(ROLES.map((r) => `create role ${r};`).join("\n"));
  await db.exec(`
create schema auth; create schema storage; create schema realtime; create schema extensions;
create schema cron; create schema net; create schema vault; create schema graphql; create schema graphql_public;
create table auth.users (id uuid primary key, email text, phone text, role text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz default now(), updated_at timestamptz);
create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid, created_at timestamptz default now(), updated_at timestamptz default now(), not_after timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.email() returns text language sql stable as $$ select auth.jwt()->>'email' $$;
create table storage.buckets (id text primary key, name text not null, owner uuid, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text, metadata jsonb, path_tokens text[], created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz, version text, user_metadata jsonb, level integer);
alter table storage.objects enable row level security; alter table storage.buckets enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select reverse(split_part(reverse(name), '.', 1)) $$;
create table realtime.messages (id uuid default gen_random_uuid(), topic text not null, extension text not null default 'broadcast', payload jsonb, event text, private boolean default false, inserted_at timestamptz default now(), updated_at timestamptz default now());
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create publication supabase_realtime;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true, database text default current_database(), username text default current_user);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values ($1,$2,$3) on conflict (jobname) do update set schedule=excluded.schedule, command=excluded.command returning jobid $$;
create function cron.unschedule(job_name text) returns boolean language sql as $$ delete from cron.job where jobname=$1 returning true $$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null) returns void language sql as $$ update cron.job set active=coalesce($6, active) where jobid=$1 $$;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 1::bigint $$;
create function net.http_get(url text, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 1::bigint $$;
create view vault.decrypted_secrets as select null::uuid id, null::text name, null::text decrypted_secret;
create extension pgcrypto with schema extensions; create extension "uuid-ossp" with schema extensions;
grant usage on schema public, extensions, auth, storage, realtime to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
`);
}
// PGlite fica fora do projeto (mesma convenção de supabase/tests/permission-scope-cache.mjs):
// npm i --prefix <pasta externa> @electric-sql/pglite@0.6.3 e PGLITE_MODULE=<pasta>/node_modules/@electric-sql/pglite/dist/index.js
export async function newDb() {
  if (!process.env.PGLITE_MODULE) throw new Error("Defina PGLITE_MODULE com o caminho de @electric-sql/pglite/dist/index.js (instalado fora do projeto).");
  const main = pathToFileURL(process.env.PGLITE_MODULE);
  const { PGlite } = await import(main.href);
  const { pgcrypto } = await import(new URL("contrib/pgcrypto.js", main).href);
  const { uuid_ossp } = await import(new URL("contrib/uuid_ossp.js", main).href);
  return new PGlite({ extensions: { pgcrypto, uuid_ossp } });
}
