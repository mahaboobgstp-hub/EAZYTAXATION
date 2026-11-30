alter table public.party_ledger_code_reassignments enable row level security;
drop policy if exists party_ledger_code_reassignments_owner_insert on public.party_ledger_code_reassignments;
create policy party_ledger_code_reassignments_owner_insert on public.party_ledger_code_reassignments for insert to authenticated with check (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));
grant insert on public.party_ledger_code_reassignments to authenticated;

-- Transactional configurable range change with safe renumbering of linked party ledgers.
create or replace function public.configure_party_ledger_code_ranges(
 p_company_id uuid,p_customer_start bigint,p_customer_end bigint,p_supplier_start bigint,p_supplier_end bigint
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_count bigint; v_conflicts bigint; v_result jsonb;
begin
 if p_company_id is null or p_customer_start<=0 or p_supplier_start<=0 or p_customer_end<p_customer_start or p_supplier_end<p_supplier_start then raise exception 'Ledger code ranges must be valid positive integer ranges'; end if;
 if p_customer_start<=p_supplier_end and p_supplier_start<=p_customer_end then raise exception 'Customer and supplier ranges must not overlap'; end if;
 if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(p_company_id::text||':party_master'));
 create temporary table party_range_map(company_id uuid,role text,party_id uuid,ledger_id uuid,new_code text,primary key(company_id,role,party_id)) on commit drop;
 insert into party_range_map
 select c.company_id,'customer',c.id,coa.id,(p_customer_start+row_number() over(order by c.created_at nulls last,c.id)-1)::text
 from public.customers c join public.chart_of_accounts coa on coa.company_id=c.company_id and coa.id=c.ledger_id and coa.linked_party_id=c.id and coa.party_type='Customer'
 where c.company_id=p_company_id;
 insert into party_range_map
 select v.company_id,'supplier',v.id,coa.id,(p_supplier_start+row_number() over(order by v.created_at nulls last,v.id)-1)::text
 from public.vendors v join public.chart_of_accounts coa on coa.company_id=v.company_id and coa.id=v.ledger_id and coa.linked_party_id=v.id and coa.party_type='Supplier'
 where v.company_id=p_company_id;
 select count(*) into v_count from party_range_map where role='customer';
 if v_count>p_customer_end-p_customer_start+1 then raise exception 'Customer code range is too small for linked parties'; end if;
 select count(*) into v_count from party_range_map where role='supplier';
 if v_count>p_supplier_end-p_supplier_start+1 then raise exception 'Supplier code range is too small for linked parties'; end if;
 select count(*) into v_conflicts from party_range_map m join public.chart_of_accounts coa on coa.company_id=m.company_id and coa.ledger_code=m.new_code and coa.id<>m.ledger_id left join party_range_map changed on changed.ledger_id=coa.id where changed.ledger_id is null;
 if v_conflicts>0 then raise exception 'New code ranges conflict with unrelated ledgers'; end if;
 insert into public.party_ledger_code_reassignments(company_id,party_role,party_id,ledger_id,old_ledger_code,new_ledger_code)
 select m.company_id,m.role,m.party_id,m.ledger_id,coa.ledger_code,m.new_code from party_range_map m join public.chart_of_accounts coa on coa.id=m.ledger_id;
 update public.chart_of_accounts coa set ledger_code='TMP-RANGE-'||m.role||'-'||m.ledger_id::text from party_range_map m where coa.company_id=m.company_id and coa.id=m.ledger_id;
 update public.chart_of_accounts coa set ledger_code=m.new_code from party_range_map m where coa.company_id=m.company_id and coa.id=m.ledger_id;
 update public.customers c set ledger_code=m.new_code from party_range_map m where m.role='customer' and c.company_id=m.company_id and c.id=m.party_id;
 update public.vendors v set ledger_code=m.new_code from party_range_map m where m.role='supplier' and v.company_id=m.company_id and v.id=m.party_id;
 insert into public.party_ledger_code_settings(company_id,party_role,range_start,range_end,updated_at) values
 (p_company_id,'customer',p_customer_start,p_customer_end,now()),(p_company_id,'supplier',p_supplier_start,p_supplier_end,now())
 on conflict(company_id,party_role) do update set range_start=excluded.range_start,range_end=excluded.range_end,updated_at=now();
 return jsonb_build_object('customer_range',jsonb_build_array(p_customer_start,p_customer_end),'supplier_range',jsonb_build_array(p_supplier_start,p_supplier_end),'linked_customers', (select count(*) from party_range_map where role='customer'),'linked_suppliers',(select count(*) from party_range_map where role='supplier'));
end $$;
revoke all on function public.configure_party_ledger_code_ranges(uuid,bigint,bigint,bigint,bigint) from public;
grant execute on function public.configure_party_ledger_code_ranges(uuid,bigint,bigint,bigint,bigint) to authenticated;
