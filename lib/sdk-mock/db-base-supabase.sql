-- Studio ベーススキーマ (Supabase 用)
--
-- 用途: ローカル Docker Supabase または Studio 専用クラウド Supabase に
-- AppHarbor のコアテーブルを用意する。Studio のローカル PGlite から
-- データを移行する前に「organizations / profiles / apps」が必要なため。
--
-- PGlite 用 db-base.sql との違い:
--   - 全テーブルを `studio` スキーマに入れる (public との衝突を避ける)
--   - auth スキーマ / auth.users は作らない (Supabase が標準で提供)
--   - storage スキーマ / storage.buckets/objects は作らない (Supabase が標準で提供)
--   - auth.uid() / auth.jwt() は作らない (Supabase が標準で提供)
--   - seed データは入れない (PGlite からの移行で投入する)
--
-- 冪等: create table if not exists / create or replace function

-- ============================================================
-- studio スキーマ (public と完全分離)
-- ============================================================

create schema if not exists studio;
set search_path to studio, public;

-- ============================================================
-- コアテーブル
-- ============================================================

create table if not exists organizations (
  id         uuid primary key default gen_random_uuid(),
  slug       text unique,
  name       text,
  status     text default 'active',
  deleted_at timestamptz
);

create table if not exists departments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid references organizations(id) on delete cascade,
  parent_id       uuid,
  name            text,
  display_order   int default 0,
  deleted_at      timestamptz
);

create table if not exists profiles (
  id              uuid primary key,
  organization_id uuid references organizations(id) on delete cascade,
  org_role        text default 'member',
  department_id   uuid references departments(id) on delete set null,
  display_name    text,
  status          text default 'active'
);

create table if not exists apps (
  id                 uuid primary key default gen_random_uuid(),
  app_id             text unique,
  display_name       text,
  description        text,
  version            text,
  icon               text,
  permissions        text[] default '{}',
  default_permission text,
  status             text default 'active',
  deleted_at         timestamptz,
  created_at         timestamptz default now(),
  updated_at         timestamptz default now()
);

-- ============================================================
-- 共通関数
-- ============================================================

create or replace function update_updated_at() returns trigger
  language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- アクセス権限（セキュリティ点検 S-1・2026-12-13）
--
-- Studio は studio スキーマに service_role のキーだけで入る
-- （lib/sdk-mock/supabase-real.ts）。service_role は RLS を素通りするので、
-- anon（未ログイン）・authenticated（ログイン済み）には何も渡さない。
-- 以前は両者に全権限を渡していたため、公開キーだけで studio の表を
-- 読み書き削除できた。本体の 20260726220900_lockdown_studio_schema.sql と同じ形に揃える。
-- ============================================================

grant usage on schema studio to service_role;
grant all on all tables    in schema studio to service_role;
grant all on all sequences in schema studio to service_role;
grant all on all functions in schema studio to service_role;

revoke usage on schema studio from anon, authenticated;
revoke all on all tables    in schema studio from anon, authenticated;
revoke all on all sequences in schema studio from anon, authenticated;
revoke all on all functions in schema studio from anon, authenticated;

-- 新しく作る表・シーケンス・関数も、service_role だけに付ける
alter default privileges in schema studio grant  all on tables    to service_role;
alter default privileges in schema studio grant  all on sequences to service_role;
alter default privileges in schema studio grant  all on functions to service_role;
alter default privileges in schema studio revoke all on tables    from anon, authenticated;
alter default privileges in schema studio revoke all on sequences from anon, authenticated;
alter default privileges in schema studio revoke all on functions from anon, authenticated;

-- 全表で RLS を有効に（決まりが無い＝anon・authenticated は全部拒否。service_role は素通り）
do $$
declare r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'studio' and c.relkind = 'r'
  loop
    execute format('alter table studio.%I enable row level security', r.relname);
  end loop;
end;
$$;
