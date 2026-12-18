-- Data-only migration: all pre-existing events remain public.
begin;
update public.events set visibility = 'public' where visibility is null;
commit;
