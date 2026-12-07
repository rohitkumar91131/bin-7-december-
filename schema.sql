-- Run once in Supabase SQL Editor.
create table if not exists public.backup_batches (
  batch_id bigint primary key,
  generated_at timestamptz,
  bin_chat_id bigint not null,
  uploaded_bytes bigint not null default 0,
  manifest_name text not null,
  parts_count integer not null default 0,
  assets_count integer not null default 0,
  json_chat_id bigint,
  json_chat_message_id bigint
);
alter table public.backup_batches add column if not exists json_chat_id bigint;
alter table public.backup_batches add column if not exists json_chat_message_id bigint;
create table if not exists public.backup_files (
  file_id text primary key,
  path text not null,
  display_name text not null,
  original_size bigint not null default 0,
  mtime_ns numeric(20,0) not null default 0,
  file_date timestamptz not null,
  extension text,
  is_folder boolean not null default false
);
create index if not exists backup_files_date_idx on public.backup_files(file_date desc);
create table if not exists public.backup_parts (
  part_id text primary key,
  file_id text not null references public.backup_files(file_id) on delete cascade,
  part_number integer not null,
  total_parts integer not null,
  size_bytes bigint not null default 0,
  sha256 text,
  telegram_message_id bigint not null,
  batch_id bigint not null references public.backup_batches(batch_id) on delete cascade,
  previous_part text,
  next_part text
);
create index if not exists backup_parts_file_idx on public.backup_parts(file_id, part_number);
create table if not exists public.backup_assets (
  asset_id text primary key,
  file_id text not null references public.backup_files(file_id) on delete cascade,
  kind text not null,
  size_bytes bigint not null default 0,
  sha256 text,
  telegram_message_id bigint not null,
  batch_id bigint not null references public.backup_batches(batch_id) on delete cascade
);
create index if not exists backup_assets_kind_idx on public.backup_assets(kind, file_id);
create table if not exists public.telegram_manifest_sync (
  json_chat_id bigint not null,
  message_id bigint not null,
  batch_id bigint not null references public.backup_batches(batch_id) on delete cascade,
  manifest_name text not null,
  synced_at timestamptz not null default now(),
  primary key (json_chat_id, message_id)
);
create index if not exists telegram_manifest_sync_batch_idx on public.telegram_manifest_sync(batch_id);
create table if not exists public.telegram_backfill_state (
  json_chat_id bigint primary key,
  next_offset_id bigint not null default 0,
  messages_scanned bigint not null default 0,
  manifests_synced bigint not null default 0,
  is_complete boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.telegram_backfill_state enable row level security;
alter table public.backup_batches enable row level security;
alter table public.backup_files enable row level security;
alter table public.backup_parts enable row level security;
alter table public.backup_assets enable row level security;
alter table public.telegram_manifest_sync enable row level security;
-- Local Python only: the service-role key bypasses RLS. Never expose it in browser code.
