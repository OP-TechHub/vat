-- TIEP › Exports / Local Sales Register: Confirm cancellation.
--
-- A MUD's cancellation is confirmed (Cancellation column, or the MUD pop-up) once the MUD is saved and both the
-- Submitted MUD (signed copy) and the TIEP write-off note are attached. Confirming posts every allocation of the
-- MUD to the Cancellation Ledger as Completed and sets the MUD to cancelled; from then on it cannot be revised:
-- not re-saved (tiep_save_mud already refuses), withdrawn (tiep_withdraw_mud: saved only), re-recorded, nor its
-- documents replaced.
-- Same signature as in 0026; adds the checks. Run once in the Supabase SQL Editor.
set search_path = vat_claims, public;

create or replace function tiep_record_writeoff(p_company uuid, p_mud uuid, p_writeoff jsonb, p_head jsonb, p_allocs jsonb) returns int
language plpgsql security definer set search_path = vat_claims, public as $$
declare m tiep_muds; n int;
begin
  select * into m from tiep_muds where id = p_mud and company_id = p_company for update;
  if not found then raise exception 'MUD not found' using errcode = 'P0002'; end if;
  if not tiep_can(p_company, tiep_inv_tab(m.type), 'edit') then
    raise exception 'You do not have edit permission on this TIEP register.' using errcode = '42501';
  end if;
  if m.status = 'draft' then raise exception 'Save the MUD before confirming its cancellation.' using errcode = '22023'; end if;
  if m.status = 'cancelled' then raise exception 'This MUD''s cancellation is already confirmed; it cannot be revised.' using errcode = '22023'; end if;
  if coalesce(m.docs->'mudSigned', 'null'::jsonb) = 'null'::jsonb then
    raise exception 'Attach the Submitted MUD (signed copy) before confirming the cancellation.' using errcode = '22023';
  end if;
  if coalesce(m.docs->'writeoff', 'null'::jsonb) = 'null'::jsonb and coalesce(p_writeoff->'doc', 'null'::jsonb) = 'null'::jsonb then
    raise exception 'Attach the TIEP write-off note before confirming the cancellation.' using errcode = '22023';
  end if;
  perform change_label('Confirmed customs cancellation of MUD ' || coalesce(m.mud->>'ref', ''), 'edit');
  n := tiep_write_mud_rows(p_company, p_mud, 'Completed', p_head, p_allocs);
  update tiep_muds set status = 'cancelled', writeoff = p_writeoff,
    docs = case when p_writeoff ? 'doc' and p_writeoff->'doc' <> 'null'::jsonb then docs || jsonb_build_object('writeoff', p_writeoff->'doc') else docs end,
    updated_at = now(), updated_by = auth.uid()
  where id = p_mud;
  return n;
end $$;

-- Documents of a cancelled MUD stay as they are: block changes to docs once cancelled.
create or replace function tiep_muds_lock_cancelled() returns trigger
language plpgsql set search_path = vat_claims, public as $$
begin
  -- rekey_local_purchase (0043) renames import-line keys inside the MUD; that is not a revision.
  if coalesce(current_setting('vat_claims.rekey', true), '') = 'on' then return new; end if;
  if old.status = 'cancelled' and (new.docs is distinct from old.docs or new.mud is distinct from old.mud
                                   or new.writeoff is distinct from old.writeoff or new.status is distinct from old.status) then
    raise exception 'This MUD''s cancellation is confirmed; it cannot be revised.' using errcode = '22023';
  end if;
  return new;
end $$;

drop trigger if exists tiep_muds_lock_cancelled on tiep_muds;
create trigger tiep_muds_lock_cancelled before update on tiep_muds
  for each row execute function tiep_muds_lock_cancelled();

notify pgrst, 'reload schema';
