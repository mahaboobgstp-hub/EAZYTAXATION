-- Reassign only linked Customer/Supplier ledger codes into configured ranges.
-- Ledger IDs, party IDs, voucher references, balances and opening balances are preserved.
create table if not exists public.party_ledger_code_reassignments (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,
 party_role text not null,
 party_id uuid not null,
 ledger_id uuid not null,
 old_ledger_code text,
 new_ledger_code text not null,
 changed_at timestamptz not null default now(),
 changed_by uuid default auth.uid()
);
alter table public.party_ledger_code_reassignments enable row level security;
drop policy if exists party_ledger_code_reassignments_owner_read on public.party_ledger_code_reassignments;
create policy party_ledger_code_reassignments_owner_read on public.party_ledger_code_reassignments for select to authenticated using (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));
grant select on public.party_ledger_code_reassignments to authenticated;

do $$
declare v_conf record; v_count integer; v_conflicts integer;
begin
 if exists(select 1 from public.party_ledger_code_settings c join public.party_ledger_code_settings s on s.company_id=c.company_id and s.party_role='supplier' and c.party_role='customer' and c.range_start<=s.range_end and s.range_start<=c.range_end) then
   raise exception 'Customer and supplier code ranges overlap. Configure non-overlapping ranges before reassignment.';
 end if;
 create temporary table party_code_map(company_id uuid,role text,party_id uuid,ledger_id uuid,old_code text,new_code text,primary key(company_id,role,party_id)) on commit drop;
 for v_conf in select company_id,party_role,range_start,range_end from public.party_ledger_code_settings order by company_id,party_role loop
   if v_conf.party_role='customer' then
    insert into party_code_map
    select c.company_id,'customer',c.id,c.ledger_id,coa.ledger_code,
      (v_conf.range_start + row_number() over(order by c.created_at nulls last,c.id)-1)::text
    from public.customers c join public.chart_of_accounts coa on coa.company_id=c.company_id and coa.id=c.ledger_id and coa.linked_party_id=c.id and coa.party_type='Customer'
    where c.company_id=v_conf.company_id;
   else
    insert into party_code_map
    select v.company_id,'supplier',v.id,v.ledger_id,coa.ledger_code,
      (v_conf.range_start + row_number() over(order by v.created_at nulls last,v.id)-1)::text
    from public.vendors v join public.chart_of_accounts coa on coa.company_id=v.company_id and coa.id=v.ledger_id and coa.linked_party_id=v.id and coa.party_type='Supplier'
    where v.company_id=v_conf.company_id;
   end if;
   select count(*) into v_count from party_code_map where company_id=v_conf.company_id and role=v_conf.party_role;
   if v_count>v_conf.range_end-v_conf.range_start+1 then raise exception 'Configured ledger code range is too small for company %, role %',v_conf.company_id,v_conf.party_role; end if;
 end loop;
 -- Detect conflicts with unrelated COA ledgers before changing any codes.
 select count(*) into v_conflicts from party_code_map m join public.chart_of_accounts coa on coa.company_id=m.company_id and coa.ledger_code=m.new_code and coa.id<>m.ledger_id left join party_code_map changed on changed.company_id=coa.company_id and changed.ledger_id=coa.id where changed.ledger_id is null;
 if v_conflicts>0 then raise exception 'Party ledger code reassignment conflicts with unrelated ledgers. Migration aborted without changes.'; end if;
 insert into public.party_ledger_code_reassignments(company_id,party_role,party_id,ledger_id,old_ledger_code,new_ledger_code)
 select company_id,role,party_id,ledger_id,old_code,new_code from party_code_map;
 update public.chart_of_accounts coa set ledger_code='TMP-'||m.role||'-'||m.ledger_id::text from party_code_map m where coa.company_id=m.company_id and coa.id=m.ledger_id;
 update public.chart_of_accounts coa set ledger_code=m.new_code from party_code_map m where coa.company_id=m.company_id and coa.id=m.ledger_id;
 update public.customers c set ledger_code=m.new_code from party_code_map m where m.role='customer' and c.company_id=m.company_id and c.id=m.party_id;
 update public.vendors v set ledger_code=m.new_code from party_code_map m where m.role='supplier' and v.company_id=m.company_id and v.id=m.party_id;
end $$;
