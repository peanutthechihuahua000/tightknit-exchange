-- Tightknit Exchange — core database schema
-- Paste this whole file into Supabase: Dashboard -> SQL Editor -> New query -> Run

-- ============ PROFILES ============
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  display_name text not null,
  about text default '',
  phone text default '',
  contact_email text default '',
  address text default '',              -- private street address, never shown publicly
  neighborhood text default '',
  city text default '',
  county text default '',
  state text default '',
  lat double precision,
  lng double precision,
  show_pin boolean not null default false,   -- hidden from map by default, per your original design
  delivery_driver boolean not null default false,
  professions jsonb not null default '[]'::jsonb,  -- [{profession, licenses}]
  avatar_url text,
  is_admin boolean not null default false,   -- only ever set by you, directly in SQL (see step below)
  is_moderator boolean not null default false,
  banned boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles are readable by any signed-in user"
  on public.profiles for select
  using (auth.role() = 'authenticated');

create policy "a user can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "a user can update their own profile"
  on public.profiles for update
  using (auth.uid() = id);

-- Protects is_admin / is_moderator / banned from being changed by the
-- profile owner themselves, even though the update policy above lets
-- them update their own row. Only a direct SQL edit (as the Supabase
-- service role, i.e. you in the SQL editor) can change these.
create or replace function public.protect_privileged_profile_fields()
returns trigger as $$
begin
  if auth.role() <> 'service_role' then
    new.is_admin := old.is_admin;
    new.is_moderator := old.is_moderator;
    new.banned := old.banned;
  end if;
  return new;
end;
$$ language plpgsql security definer;

create trigger protect_privileged_profile_fields
  before update on public.profiles
  for each row execute function public.protect_privileged_profile_fields();

-- ============ MARKETPLACE LISTINGS ============
create table public.listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  category text not null default 'Other',
  price text not null default '',
  description text default '',
  photos jsonb not null default '[]'::jsonb,  -- array of storage URLs
  allow_full boolean not null default true,
  allow_disc boolean not null default false,
  allow_barter boolean not null default false,
  allow_cash boolean not null default true,
  allow_delivery boolean not null default true,
  sold boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.listings enable row level security;

create policy "listings are readable by any signed-in user"
  on public.listings for select
  using (auth.role() = 'authenticated');

create policy "a user can create their own listings"
  on public.listings for insert
  with check (auth.uid() = owner_id);

create policy "a user can update their own listings"
  on public.listings for update
  using (auth.uid() = owner_id);

create policy "a user can delete their own listings"
  on public.listings for delete
  using (auth.uid() = owner_id);

-- ============ COMMUNITY BOARD POSTS ============
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);

alter table public.posts enable row level security;

create policy "posts are readable by any signed-in user"
  on public.posts for select
  using (auth.role() = 'authenticated');

create policy "a user can create their own posts"
  on public.posts for insert
  with check (auth.uid() = author_id);

create policy "a user can delete their own posts"
  on public.posts for delete
  using (auth.uid() = author_id);

-- ============ LOCAL ALERTS ============
create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  type text not null default 'Other',
  title text not null,
  details text default '',
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.alerts enable row level security;

create policy "alerts are readable by any signed-in user"
  on public.alerts for select
  using (auth.role() = 'authenticated');

create policy "a user can create their own alerts"
  on public.alerts for insert
  with check (auth.uid() = author_id);

create policy "a user can update or resolve their own alerts"
  on public.alerts for update
  using (auth.uid() = author_id);

create policy "a user can delete their own alerts"
  on public.alerts for delete
  using (auth.uid() = author_id);

-- ============ STORAGE BUCKETS (profile pictures & listing photos) ============
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('listing-photos', 'listing-photos', true)
on conflict (id) do nothing;

create policy "anyone can view avatars"
  on storage.objects for select
  using (bucket_id = 'avatars');

create policy "a signed-in user can upload their own avatar"
  on storage.objects for insert
  with check (bucket_id = 'avatars' and auth.role() = 'authenticated' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "a signed-in user can replace or delete their own avatar"
  on storage.objects for update
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "a signed-in user can delete their own avatar"
  on storage.objects for delete
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "anyone can view listing photos"
  on storage.objects for select
  using (bucket_id = 'listing-photos');

create policy "a signed-in user can upload their own listing photos"
  on storage.objects for insert
  with check (bucket_id = 'listing-photos' and auth.role() = 'authenticated' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "a signed-in user can delete their own listing photos"
  on storage.objects for delete
  using (bucket_id = 'listing-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- ============ MAKE YOUR ACCOUNT THE SITE OWNER ============
-- Run this LAST, after you have signed up once in the live app with
-- lightoftheworldinitiative@gmail.com. It finds your account by email
-- and flips is_admin on, bypassing the trigger above because it is run
-- here as you (the project owner) in the SQL editor, not through the app.
--
-- update public.profiles set is_admin = true
--   where id = (select id from auth.users where email = 'lightoftheworldinitiative@gmail.com');
