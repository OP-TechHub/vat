-- Prioritise a MUD in the FIFO queue (MUD dialog).
--
-- prio_at is set when a user asks for an invoice's (or group's) MUD to be allocated before the other MUDs pending
-- confirmation: the FIFO proposals give prioritised MUDs the oldest free import lines first (earliest prio_at
-- first), then the rest of the queue oldest invoice first, as before. Null = normal date order.
-- Cleared automatically once the MUD is saved (or cancelled), so a withdrawn MUD goes back to its date position.
-- Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

alter table tiep_muds add column if not exists prio_at timestamptz;

create or replace function tiep_muds_clear_prio() returns trigger
language plpgsql as $$
begin
  if new.status <> 'draft' then
    new.prio_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists tiep_muds_clear_prio on tiep_muds;
create trigger tiep_muds_clear_prio before update of status on tiep_muds
  for each row execute function tiep_muds_clear_prio();

notify pgrst, 'reload schema';
