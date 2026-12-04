-- FaceFit: cole tudo no Supabase > SQL Editor > New query > Run

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nick text not null,
  photo text,
  card text default 'c0', frame text default 'f0', tit text default 't0', nc text default 'n0',
  elo int default 0, lvl int default 1, placed boolean default false,
  km numeric default 0, workouts int default 0, wins int default 0, best_rating numeric default 0,
  fire boolean default false, streak int default 0,
  updated_at timestamptz default now()
);
create unique index if not exists profiles_nick_idx on public.profiles (lower(nick));
alter table public.profiles enable row level security;
drop policy if exists "perfis visiveis" on public.profiles;
drop policy if exists "cria o seu" on public.profiles;
drop policy if exists "edita o seu" on public.profiles;
create policy "perfis visiveis" on public.profiles for select using (true);
create policy "cria o seu" on public.profiles for insert with check (auth.uid() = id);
create policy "edita o seu" on public.profiles for update using (auth.uid() = id);

create table if not exists public.activities (
  user_id uuid references auth.users on delete cascade,
  id bigint,
  t timestamptz, type text, label text, xp int, rating numeric, win boolean,
  km numeric, min numeric, kcal int, info text, path jsonb,
  primary key (user_id, id)
);
alter table public.activities enable row level security;
drop policy if exists "atividades visiveis" on public.activities;
drop policy if exists "insere as suas" on public.activities;
drop policy if exists "edita as suas" on public.activities;
drop policy if exists "apaga as suas" on public.activities;
create policy "atividades visiveis" on public.activities for select using (true);
create policy "insere as suas" on public.activities for insert with check (auth.uid() = user_id);
create policy "edita as suas" on public.activities for update using (auth.uid() = user_id);
create policy "apaga as suas" on public.activities for delete using (auth.uid() = user_id);

create table if not exists public.friends (
  user_id uuid references auth.users on delete cascade,
  friend_id uuid references auth.users on delete cascade,
  created_at timestamptz default now(),
  primary key (user_id, friend_id)
);
alter table public.friends enable row level security;
drop policy if exists "ve os seus amigos" on public.friends;
drop policy if exists "adiciona amigo" on public.friends;
drop policy if exists "remove amigo" on public.friends;
create policy "ve os seus amigos" on public.friends for select using (auth.uid() = user_id);
create policy "adiciona amigo" on public.friends for insert with check (auth.uid() = user_id);
create policy "remove amigo" on public.friends for delete using (auth.uid() = user_id);

create table if not exists public.ai_usage (
  user_id uuid references auth.users on delete cascade,
  day date,
  n int default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;

create or replace function public.use_ai() returns int
language plpgsql security definer set search_path = public as $$
declare c int;
begin
  if auth.uid() is null then raise exception 'login'; end if;
  insert into ai_usage (user_id, day, n) values (auth.uid(), current_date, 1)
  on conflict (user_id, day) do update set n = ai_usage.n + 1
  returning n into c;
  return c;
end $$;
revoke all on function public.use_ai() from public, anon;
grant execute on function public.use_ai() to authenticated;

-- apagar a própria conta (chamado pelo app)
create or replace function public.delete_me() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'login'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_me() from public, anon;
grant execute on function public.delete_me() to authenticated;

-- progresso completo na nuvem (só o dono vê)
create table if not exists public.saves (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb,
  updated_at timestamptz default now()
);
alter table public.saves enable row level security;
drop policy if exists "ve o seu save" on public.saves;
drop policy if exists "grava o seu save" on public.saves;
drop policy if exists "atualiza o seu save" on public.saves;
create policy "ve o seu save" on public.saves for select using (auth.uid() = user_id);
create policy "grava o seu save" on public.saves for insert with check (auth.uid() = user_id);
create policy "atualiza o seu save" on public.saves for update using (auth.uid() = user_id);

-- bandeira do país no ranking
alter table public.profiles add column if not exists country text;

-- permissões (projetos novos do Supabase não liberam as tabelas sozinhos)
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.activities to anon;
grant select, insert, update, delete on public.profiles, public.activities, public.friends, public.saves to authenticated;
grant select, insert, update on public.ai_usage to authenticated;
grant execute on function public.use_ai() to authenticated;
grant execute on function public.delete_me() to authenticated;

-- Steam vinculada (só o servidor do FaceFit grava esses campos)
alter table public.profiles add column if not exists steam_id text;
alter table public.profiles add column if not exists steam_name text;
alter table public.profiles add column if not exists steam_avatar text;
alter table public.profiles add column if not exists steam_url text;
revoke insert, update on public.profiles from authenticated;
grant insert (id, nick, photo, card, frame, tit, nc, elo, lvl, placed, km, workouts, wins, best_rating, fire, streak, updated_at, country) on public.profiles to authenticated;
grant update (id, nick, photo, card, frame, tit, nc, elo, lvl, placed, km, workouts, wins, best_rating, fire, streak, updated_at, country) on public.profiles to authenticated;

-- data de criação da conta (mostrada nos perfis)
alter table public.profiles add column if not exists created_at timestamptz default now();
update public.profiles p set created_at = u.created_at from auth.users u where u.id = p.id;

-- seasons (1 por mês)
alter table public.profiles add column if not exists season text;
alter table public.profiles add column if not exists season_xp int default 0;
grant insert (season, season_xp), update (season, season_xp) on public.profiles to authenticated;

-- ===== Amizades (pedidos) + Chat =====
drop policy if exists "ve quem te adicionou" on public.friends;
create policy "ve quem te adicionou" on public.friends for select using (auth.uid() = friend_id);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  from_id uuid not null references auth.users(id) on delete cascade,
  to_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists messages_to on public.messages (to_id, read_at);
create index if not exists messages_from on public.messages (from_id, to_id, id);
alter table public.messages enable row level security;
drop policy if exists "ve suas mensagens" on public.messages;
drop policy if exists "manda pra amigo" on public.messages;
drop policy if exists "marca como lida" on public.messages;
create policy "ve suas mensagens" on public.messages for select using (auth.uid() = from_id or auth.uid() = to_id);
create policy "manda pra amigo" on public.messages for insert with check (
  auth.uid() = from_id
  and exists (select 1 from public.friends f where f.user_id = from_id and f.friend_id = to_id)
  and exists (select 1 from public.friends f where f.user_id = to_id and f.friend_id = from_id)
);
create policy "marca como lida" on public.messages for update using (auth.uid() = to_id) with check (auth.uid() = to_id);
grant select, insert on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;
grant all on public.messages to service_role;

-- ===== Notificações push =====
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);
alter table public.push_subs enable row level security;
drop policy if exists "gerencia seus dispositivos" on public.push_subs;
create policy "gerencia seus dispositivos" on public.push_subs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.push_subs to authenticated;
grant all on public.push_subs to service_role;

-- ===== Party (treinar junto) =====
create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  leader uuid not null references auth.users(id) on delete cascade,
  guest uuid not null references auth.users(id) on delete cascade,
  status text not null default 'invite' check (status in ('invite','lobby','live','done','cancel')),
  plan jsonb,
  round int not null default 0,
  started_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists parties_leader on public.parties (leader, status);
create index if not exists parties_guest on public.parties (guest, status);
alter table public.parties enable row level security;
drop policy if exists "ve suas parties" on public.parties;
drop policy if exists "cria party com amigo" on public.parties;
drop policy if exists "membros atualizam" on public.parties;
create policy "ve suas parties" on public.parties for select using (auth.uid() = leader or auth.uid() = guest);
create policy "cria party com amigo" on public.parties for insert with check (
  auth.uid() = leader and leader <> guest
  and exists (select 1 from public.friends f where f.user_id = leader and f.friend_id = guest)
  and exists (select 1 from public.friends f where f.user_id = guest and f.friend_id = leader)
);
create policy "membros atualizam" on public.parties for update using (auth.uid() = leader or auth.uid() = guest) with check (auth.uid() = leader or auth.uid() = guest);
grant select, insert on public.parties to authenticated;
grant update (status, plan, round, started_at) on public.parties to authenticated;
grant all on public.parties to service_role;

create table if not exists public.party_res (
  party_id uuid not null references public.parties(id) on delete cascade,
  round int not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rating numeric,
  xp int not null default 0,
  label text,
  created_at timestamptz not null default now(),
  primary key (party_id, round, user_id)
);
alter table public.party_res enable row level security;
drop policy if exists "ve resultados da party" on public.party_res;
drop policy if exists "manda seu resultado" on public.party_res;
create policy "ve resultados da party" on public.party_res for select using (exists (select 1 from public.parties p where p.id = party_id and auth.uid() in (p.leader, p.guest)));
create policy "manda seu resultado" on public.party_res for insert with check (auth.uid() = user_id and exists (select 1 from public.parties p where p.id = party_id and auth.uid() in (p.leader, p.guest)));
grant select, insert on public.party_res to authenticated;
grant all on public.party_res to service_role;

-- ===== Premium =====
-- premium_until e trial_used só podem ser alterados pelo servidor (service_role); o app só lê.
alter table public.profiles add column if not exists premium_until timestamptz;
alter table public.profiles add column if not exists trial_used boolean not null default false;

-- ===================== Pagamentos (Cakto) =====================
-- Só o servidor (webhook /api/cakto com service_role) escreve aqui. Cada um só lê as próprias compras.
create table if not exists public.payments (
  id text primary key,            -- id do pedido na Cakto (evita liberar 2x)
  uid uuid references auth.users(id) on delete set null,
  event text, item text, offer text, sub_id text,
  amount numeric default 0, email text,
  fp int not null default 0, days int not null default 0,
  status text not null default 'paid',  -- paid | pending (sem usuário) | refunded
  created_at timestamptz not null default now()
);
create index if not exists payments_uid on public.payments(uid);
create index if not exists payments_sub on public.payments(sub_id);
alter table public.payments enable row level security;
drop policy if exists "payments own" on public.payments;
create policy "payments own" on public.payments for select to authenticated using (uid = auth.uid());
revoke all on public.payments from anon, authenticated;
grant select (id, uid, item, fp, days, status, created_at) on public.payments to authenticated;
grant all on public.payments to service_role;
