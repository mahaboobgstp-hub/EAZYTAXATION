-- Controlled delete for unposted manual journals and immutable reversal for posted manual journals.
create table if not exists public.accounting_voucher_action_audit (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  voucher_id uuid,
  voucher_number text not null,
  action text not null check (action in ('DELETE_DRAFT','REVERSE_POSTED')),
  reason text,
  performed_by uuid references auth.users(id),
  performed_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
alter table public.accounting_voucher_action_audit enable row level security;
drop policy if exists "Company users read voucher action audit" on public.accounting_voucher_action_audit;
create policy "Company users read voucher action audit" on public.accounting_voucher_action_audit
for select using (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));
grant select, insert on public.accounting_voucher_action_audit to authenticated;
drop policy if exists "Company users insert voucher action audit" on public.accounting_voucher_action_audit;
create policy "Company users insert voucher action audit" on public.accounting_voucher_action_audit
for insert with check (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));

-- Permit only the one-time reversal link to be added to a posted voucher.
create or replace function public.prevent_posted_accounting_mutation()
returns trigger language plpgsql security invoker set search_path=public as $$
declare v_status text;
begin
  if tg_table_name='accounting_vouchers' then
    if old.status in ('Posted','Reversed') then
      if tg_op='UPDATE'
        and old.status='Posted'
        and old.reversed_voucher_id is null
        and new.reversed_voucher_id is not null
        and (to_jsonb(new)-'reversed_voucher_id'-'updated_at')=(to_jsonb(old)-'reversed_voucher_id'-'updated_at') then
        return new;
      end if;
      raise exception 'Posted accounting vouchers are immutable. Use the controlled reversal action.';
    end if;
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='INSERT' then
    select status into v_status from public.accounting_vouchers where id=new.voucher_id and company_id=new.company_id;
  else
    select status into v_status from public.accounting_vouchers where id=old.voucher_id and company_id=old.company_id;
  end if;
  if v_status is distinct from 'Draft' then raise exception 'Journal lines can only be changed while the voucher is Draft.'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function public.delete_draft_accounting_journal(p_company_id uuid,p_voucher_id uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v public.accounting_vouchers;
begin
  if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then
    raise exception 'Company access denied';
  end if;
  select * into v from public.accounting_vouchers where id=p_voucher_id and company_id=p_company_id for update;
  if not found then raise exception 'Journal not found for this company'; end if;
  if v.voucher_type<>'Journal' or v.source_module<>'Manual' then raise exception 'Only manually created journal vouchers can be deleted here'; end if;
  if v.status<>'Draft' then raise exception 'Only draft journals can be deleted. Posted journals must be reversed.'; end if;
  if exists(select 1 from public.accounting_vouchers where company_id=p_company_id and reversed_voucher_id=v.id) then raise exception 'This journal is linked to a reversal and cannot be deleted'; end if;
  insert into public.accounting_voucher_action_audit(company_id,voucher_id,voucher_number,action,performed_by,details)
  values(p_company_id,v.id,v.voucher_number,'DELETE_DRAFT',auth.uid(),jsonb_build_object('voucher_date',v.voucher_date,'total_debit',v.total_debit,'narration',v.narration));
  delete from public.accounting_voucher_lines where company_id=p_company_id and voucher_id=v.id;
  delete from public.accounting_vouchers where company_id=p_company_id and id=v.id and status='Draft';
  return jsonb_build_object('deleted',true,'voucher_number',v.voucher_number);
end;
$$;

create or replace function public.reverse_posted_accounting_journal(p_company_id uuid,p_voucher_id uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare
  v public.accounting_vouchers;
  v_new public.accounting_vouchers;
  v_line_count integer;
  v_debit numeric(18,2);
  v_credit numeric(18,2);
begin
  if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'A reversal reason is required'; end if;
  select * into v from public.accounting_vouchers where id=p_voucher_id and company_id=p_company_id for update;
  if not found then raise exception 'Journal not found for this company'; end if;
  if v.voucher_type<>'Journal' or v.source_module<>'Manual' then raise exception 'Only manually created journal vouchers can be reversed here'; end if;
  if v.status<>'Posted' then raise exception 'Only posted journals can be reversed'; end if;
  if v.reversed_voucher_id is not null then raise exception 'This journal has already been reversed'; end if;
  select count(*),coalesce(sum(debit),0),coalesce(sum(credit),0) into v_line_count,v_debit,v_credit
    from public.accounting_voucher_lines where company_id=p_company_id and voucher_id=v.id;
  if v_line_count<2 or v_debit<=0 or round(v_debit,2)<>round(v_credit,2) then raise exception 'Original journal lines are missing or unbalanced'; end if;
  insert into public.accounting_vouchers(company_id,voucher_number,voucher_type,voucher_date,reference_number,narration,source_module,source_record_id,status,total_debit,total_credit,created_by)
  values(p_company_id,'REV-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),'Journal',current_date,v.voucher_number,
    'Reversal of '||v.voucher_number||' | Reason: '||btrim(p_reason),'Manual-Reversal',v.id,'Draft',v_debit,v_credit,auth.uid())
  returning * into v_new;
  insert into public.accounting_voucher_lines(company_id,voucher_id,ledger_id,line_number,debit,credit,line_narration,cost_centre)
  select company_id,v_new.id,ledger_id,line_number,credit,debit,
    coalesce(line_narration,'')||' | Reversal of '||v.voucher_number,cost_centre
  from public.accounting_voucher_lines where company_id=p_company_id and voucher_id=v.id order by line_number;
  update public.accounting_vouchers set status='Posted',posted_by=auth.uid(),posted_at=now(),updated_at=now()
    where id=v_new.id and company_id=p_company_id and status='Draft' returning * into v_new;
  update public.accounting_vouchers set reversed_voucher_id=v_new.id,updated_at=now()
    where id=v.id and company_id=p_company_id and reversed_voucher_id is null;
  insert into public.accounting_voucher_action_audit(company_id,voucher_id,voucher_number,action,reason,performed_by,details)
  values(p_company_id,v.id,v.voucher_number,'REVERSE_POSTED',btrim(p_reason),auth.uid(),jsonb_build_object('reversal_voucher_id',v_new.id,'reversal_voucher_number',v_new.voucher_number));
  return jsonb_build_object('reversal_voucher_id',v_new.id,'voucher_number',v_new.voucher_number,'original_voucher_number',v.voucher_number);
end;
$$;
grant execute on function public.delete_draft_accounting_journal(uuid,uuid) to authenticated;
grant execute on function public.reverse_posted_accounting_journal(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
