create table if not exists public.party_ledger_link_repairs (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id),
 party_role text not null check(party_role in ('Customer','Supplier')),
 party_id uuid not null,
 old_ledger_id uuid,
 new_ledger_id uuid not null,
 repaired_by uuid not null default auth.uid(),
 repaired_at timestamptz not null default now(),
 unique(company_id,party_role,party_id,repaired_at)
);
alter table public.party_ledger_link_repairs enable row level security;
drop policy if exists party_ledger_link_repairs_owner_read on public.party_ledger_link_repairs;
create policy party_ledger_link_repairs_owner_read on public.party_ledger_link_repairs for select to authenticated using (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));
grant select on public.party_ledger_link_repairs to authenticated;
grant insert on public.party_ledger_link_repairs to authenticated;
drop policy if exists party_ledger_link_repairs_owner_insert on public.party_ledger_link_repairs;
create policy party_ledger_link_repairs_owner_insert on public.party_ledger_link_repairs for insert to authenticated with check (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));

create or replace function public.repair_party_ledger_link(p_company_id uuid,p_party_role text,p_party_id uuid,p_ledger_id uuid)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_party_name text; v_gstin text; v_old_ledger uuid; v_ledger_code text; v_ledger_name text; v_party_type text; v_linked_party uuid; v_group_nature text;
begin
 if p_company_id is null or p_party_role not in ('Customer','Supplier') or p_party_id is null or p_ledger_id is null then raise exception 'Company, role, party, and ledger are required'; end if;
 if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(p_company_id::text||':party_repair'));
 if p_party_role='Customer' then
   select customer_name,gstin,ledger_id into v_party_name,v_gstin,v_old_ledger from public.customers where id=p_party_id and company_id=p_company_id;
   if v_party_name is null then raise exception 'Customer not found'; end if;
 else
   select vendor_name,gstin,ledger_id into v_party_name,v_gstin,v_old_ledger from public.vendors where id=p_party_id and company_id=p_company_id;
   if v_party_name is null then raise exception 'Supplier not found'; end if;
 end if;
 select ledger_code,ledger_name,party_type,linked_party_id,ag.account_nature into v_ledger_code,v_ledger_name,v_party_type,v_linked_party,v_group_nature
 from public.chart_of_accounts coa left join public.account_groups ag on ag.id=coa.group_id and ag.company_id=coa.company_id
 where coa.id=p_ledger_id and coa.company_id=p_company_id and coa.is_active=true;
 if v_ledger_code is null then raise exception 'Selected ledger not found or inactive'; end if;
 if v_linked_party is not null and v_linked_party<>p_party_id then raise exception 'Ledger already linked to another party'; end if;
 if p_party_role='Customer' and (v_party_type not in ('Customer','Other') or v_group_nature<>'Asset') then raise exception 'Ledger is not compatible with customer'; end if;
 if p_party_role='Supplier' and (v_party_type not in ('Supplier','Other') or v_group_nature<>'Liability') then raise exception 'Ledger is not compatible with supplier'; end if;
 if exists(select 1 from public.chart_of_accounts where company_id=p_company_id and linked_party_id=p_party_id and id<>p_ledger_id) then raise exception 'Party already has a different reciprocal ledger link; resolve first'; end if;
 if p_party_role='Customer' then
  update public.customers set ledger_id=p_ledger_id,ledger_code=v_ledger_code where id=p_party_id and company_id=p_company_id;
 else
  update public.vendors set ledger_id=p_ledger_id,ledger_code=v_ledger_code where id=p_party_id and company_id=p_company_id;
 end if;
 update public.chart_of_accounts set linked_party_id=p_party_id,party_type=p_party_role,gstin=v_gstin where id=p_ledger_id and company_id=p_company_id;
 insert into public.party_ledger_link_repairs(company_id,party_role,party_id,old_ledger_id,new_ledger_id) values(p_company_id,p_party_role,p_party_id,v_old_ledger,p_ledger_id);
 return jsonb_build_object('party_name',v_party_name,'ledger_code',v_ledger_code,'ledger_name',v_ledger_name,'old_ledger_id',v_old_ledger,'new_ledger_id',p_ledger_id);
end;
$$;
revoke all on function public.repair_party_ledger_link(uuid,text,uuid,uuid) from public;
grant execute on function public.repair_party_ledger_link(uuid,text,uuid,uuid) to authenticated;
