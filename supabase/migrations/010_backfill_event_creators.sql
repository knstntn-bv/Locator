-- The existing PoC events belong to the account specified by the project owner.
-- This user must already exist in public.users (and auth.users).
begin;
update public.events set creator_id = 'ed989e4e-f8e8-471a-a1f8-fac1c9437f33' where creator_id is null;
alter table public.events alter column creator_id set not null;
commit;
