-- Only for TEXTDB_ENABLED=false. Use the service role for the server.
create table if not exists public.login_sessions (
  id text primary key, account text not null, expires timestamptz not null
);
create index if not exists idx_session_account on public.login_sessions(account);
create index if not exists idx_session_expiry on public.login_sessions(expires);
create table if not exists public.app_opens (
  id uuid primary key default gen_random_uuid(),
  username text not null, source text not null check (source in ('web','mobile')),
  opened timestamptz not null
);
create index if not exists idx_opens_time on public.app_opens(opened,id);
alter table public.login_sessions enable row level security;
alter table public.app_opens enable row level security;
revoke all on public.login_sessions, public.app_opens from anon, authenticated;
