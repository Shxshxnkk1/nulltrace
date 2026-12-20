-- NullTrace Supabase Database & Storage Setup
-- Run this once in your Supabase Dashboard -> SQL Editor

create extension if not exists pgcrypto;

-- 1. General Scans Table (messages, URLs, files, transcripts)
create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  type text not null,
  input text not null,
  trust_score numeric not null default 50,
  risk_level text not null default 'low',
  analysis text,
  intent text default 'unknown',
  emotion text default 'none',
  patterns jsonb default '[]'::jsonb,
  risky_parts jsonb default '[]'::jsonb,
  user_id uuid references auth.users(id) on delete set null
);

-- 2. Deepfake Image Scans Table
create table if not exists public.deepfake_scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  image_name text not null,
  image_url text,
  is_ai_generated boolean not null default false,
  confidence numeric not null default 0,
  reason text,
  user_id uuid references auth.users(id) on delete set null
);

-- 3. Voice Deepfake Detector Scans Table
create table if not exists public.voice_detector_scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  voice_type text not null,
  confidence numeric not null default 0,
  spoof_probability numeric not null default 0,
  risk_level text not null default 'Low',
  summary text,
  audio_url text,
  file_name text
);

-- 4. Voice Transcripts Table
create table if not exists public.voice_transcripts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  transcript text not null,
  audio_url text,
  user_id uuid references auth.users(id) on delete set null
);

-- Enable RLS with permissive demo/app policies (tighten for multi-tenant production)
alter table public.scans enable row level security;
alter table public.deepfake_scans enable row level security;
alter table public.voice_detector_scans enable row level security;
alter table public.voice_transcripts enable row level security;

create policy "Allow public read/insert scans" on public.scans for all using (true) with check (true);
create policy "Allow public read/insert deepfake_scans" on public.deepfake_scans for all using (true) with check (true);
create policy "Allow public read/insert voice_detector_scans" on public.voice_detector_scans for all using (true) with check (true);
create policy "Allow public read/insert voice_transcripts" on public.voice_transcripts for all using (true) with check (true);

-- Storage Buckets
insert into storage.buckets (id, name, public) values ('deepfake-images', 'deepfake-images', true) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('audio-scans', 'audio-scans', true) on conflict (id) do nothing;
