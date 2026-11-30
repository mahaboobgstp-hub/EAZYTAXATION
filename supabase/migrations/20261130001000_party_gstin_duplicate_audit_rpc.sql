-- Read-only GSTIN duplicate audit. Legacy duplicate groups remain visible for manual review.
create or replace function public.audit_party_gstin_duplicates(p_company_id uuid)
returns table(party_role text,normalized_gstin text,duplicate_count integer,parties jsonb)
language plpgsql security invoker set search_path=public as $$
begin
 if p_company_id is null then raise exception 'Company is required'; end if;
 if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
 return query
 select 'Customer'::text,dups.gstin,dups.count,dups.parties from (
  select upper(regexp_replace(c.gstin,'[^A-Za-z0-9]','','g')) gstin,count(*)::integer count,
   jsonb_agg(jsonb_build_object('id',c.id,'name',c.customer_name,'ledger_id',c.ledger_id,'active',c.is_active) order by c.customer_name) parties
  from public.customers c where c.company_id=p_company_id and nullif(trim(c.gstin),'') is not null
  group by upper(regexp_replace(c.gstin,'[^A-Za-z0-9]','','g')) having count(*)>1
 ) dups
 union all
 select 'Supplier'::text,dups.gstin,dups.count,dups.parties from (
  select upper(regexp_replace(v.gstin,'[^A-Za-z0-9]','','g')) gstin,count(*)::integer count,
   jsonb_agg(jsonb_build_object('id',v.id,'name',v.vendor_name,'ledger_id',v.ledger_id,'active',v.is_active) order by v.vendor_name) parties
  from public.vendors v where v.company_id=p_company_id and nullif(trim(v.gstin),'') is not null
  group by upper(regexp_replace(v.gstin,'[^A-Za-z0-9]','','g')) having count(*)>1
 ) dups
 order by 1,2;
end;
$$;
revoke all on function public.audit_party_gstin_duplicates(uuid) from public;
grant execute on function public.audit_party_gstin_duplicates(uuid) to authenticated;
