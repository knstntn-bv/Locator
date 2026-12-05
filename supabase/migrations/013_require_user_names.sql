-- Run ONLY after manually assigning valid, unique names to all existing profiles.
begin;
alter table public.users validate constraint users_name_required;
alter table public.users alter column name set not null;
alter table public.users drop constraint users_name_required;
commit;
