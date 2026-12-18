begin;
alter table public.events add column visibility text;
commit;
