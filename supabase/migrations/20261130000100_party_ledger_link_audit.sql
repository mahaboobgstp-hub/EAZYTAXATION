-- Read-only audit for legacy party masters that are not properly linked to COA.
-- This intentionally does not modify records; matching candidates must be reviewed before linking.
create or replace function public.audit_party_ledger_links(p_company_id uuid)
returns table (
  party_role text,
  party_id uuid,
  party_name text,
  gstin text,
  current_ledger_id uuid,
  current_ledger_code text,
  current_ledger_name text,
  candidate_ledgers jsonb,
  issue text
)
language plpgsql
security invoker
set search_path=public
as $$
begin
  if p_company_id is null then raise exception 'Company is required'; end if;
  if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then
    raise exception 'Company access denied';
  end if;
  return query
  select 'Customer'::text,c.id,c.customer_name,c.gstin,c.ledger_id,coa.ledger_code,coa.ledger_name,
    coalesce((select jsonb_agg(jsonb_build_object('ledger_id',candidate.id,'ledger_code',candidate.ledger_code,'ledger_name',candidate.ledger_name,'match_reason',case when nullif(trim(c.gstin),'') is not null and upper(trim(candidate.gstin))=upper(trim(c.gstin)) then 'GSTIN' else 'Exact name' end) order by candidate.ledger_code) from public.chart_of_accounts candidate where candidate.company_id=p_company_id and candidate.is_active=true and candidate.party_type in ('Customer','Other') and candidate.linked_party_id is null and ((nullif(trim(c.gstin),'') is not null and upper(trim(candidate.gstin))=upper(trim(c.gstin))) or lower(trim(candidate.ledger_name))=lower(trim(c.customer_name)))), '[]'::jsonb),
    case when c.ledger_id is null then 'Missing ledger link' when coa.id is null then 'Broken ledger reference' when coa.linked_party_id is distinct from c.id then 'Ledger reciprocal link mismatch' else 'Needs review' end
  from public.customers c
  left join public.chart_of_accounts coa on coa.company_id=c.company_id and coa.id=c.ledger_id
  where c.company_id=p_company_id and (c.ledger_id is null or coa.id is null or coa.linked_party_id is distinct from c.id)
  union all
  select 'Supplier'::text,v.id,v.vendor_name,v.gstin,v.ledger_id,coa.ledger_code,coa.ledger_name,
    coalesce((select jsonb_agg(jsonb_build_object('ledger_id',candidate.id,'ledger_code',candidate.ledger_code,'ledger_name',candidate.ledger_name,'match_reason',case when nullif(trim(v.gstin),'') is not null and upper(trim(candidate.gstin))=upper(trim(v.gstin)) then 'GSTIN' else 'Exact name' end) order by candidate.ledger_code) from public.chart_of_accounts candidate where candidate.company_id=p_company_id and candidate.is_active=true and candidate.party_type in ('Supplier','Other') and candidate.linked_party_id is null and ((nullif(trim(v.gstin),'') is not null and upper(trim(candidate.gstin))=upper(trim(v.gstin))) or lower(trim(candidate.ledger_name))=lower(trim(v.vendor_name)))), '[]'::jsonb),
    case when v.ledger_id is null then 'Missing ledger link' when coa.id is null then 'Broken ledger reference' when coa.linked_party_id is distinct from v.id then 'Ledger reciprocal link mismatch' else 'Needs review' end
  from public.vendors v
  left join public.chart_of_accounts coa on coa.company_id=v.company_id and coa.id=v.ledger_id
  where v.company_id=p_company_id and (v.ledger_id is null or coa.id is null or coa.linked_party_id is distinct from v.id);
end;
$$;
revoke all on function public.audit_party_ledger_links(uuid) from public;
grant execute on function public.audit_party_ledger_links(uuid) to authenticated;
