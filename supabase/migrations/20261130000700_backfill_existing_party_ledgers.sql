-- Backfill reciprocal party ledgers for existing parties in accounting-enabled companies.
-- Idempotent; skips parties already linked. Preserves party/ledger IDs, vouchers and balances.
do $$
declare c record; p record; v_group uuid; v_ledger_id uuid; v_code bigint; v_start bigint; v_end bigint; v_match_count integer; v_match_id uuid;
begin
 for c in select id from public.companies where accounting_enabled=true order by id loop
  perform pg_advisory_xact_lock(hashtext(c.id::text||':party_master'));
  select id into v_group from public.account_groups where company_id=c.id and lower(group_name)='sundry debtors' and account_nature='Asset' and is_active=true limit 1;
  if v_group is null and exists(select 1 from public.customers where company_id=c.id and ledger_id is null) then raise exception 'Sundry Debtors group missing for company %',c.id; end if;
  if v_group is not null and not exists(select 1 from public.account_groups debtor join public.account_groups parent on parent.company_id=debtor.company_id and parent.id=debtor.parent_group_id where debtor.company_id=c.id and debtor.id=v_group and debtor.account_nature='Asset' and parent.account_nature='Asset' and parent.parent_group_id is null and debtor.is_active=true and parent.is_active=true) then raise exception 'Sundry Debtors group hierarchy invalid for company %',c.id; end if;
  select range_start,range_end into v_start,v_end from public.party_ledger_code_settings where company_id=c.id and party_role='customer';
  v_start:=coalesce(v_start,110001);v_end:=coalesce(v_end,119999);
  select coalesce(max(ledger_code::bigint),v_start-1) into v_code from public.chart_of_accounts where company_id=c.id and ledger_code ~ '^[0-9]+$' and ledger_code::bigint between v_start and v_end;
  for p in select id,customer_name,gstin,gst_registered,opening_balance,opening_balance_type from public.customers where company_id=c.id and ledger_id is null order by created_at nulls last,id loop
   v_code:=v_code+1;
   if v_code>v_end then raise exception 'Customer ledger code range exhausted for company %',c.id; end if;
   if exists(select 1 from public.chart_of_accounts where company_id=c.id and ledger_code=v_code::text) then raise exception 'Customer ledger code collision % for company %',v_code,c.id; end if;
   select count(*) into v_match_count from public.chart_of_accounts coa where coa.company_id=c.id and coa.is_active=true and coa.linked_party_id is null and coa.party_type in ('Customer','Other') and (lower(trim(coa.ledger_name))=lower(trim(p.customer_name)) or (nullif(trim(p.gstin),'') is not null and upper(trim(coa.gstin))=upper(trim(p.gstin))));
   if v_match_count>1 then raise exception 'Ambiguous existing customer ledgers for party %. Manual review required.',p.id; end if;
   if v_match_count=1 then
    select id into v_ledger_id from public.chart_of_accounts coa where coa.company_id=c.id and coa.is_active=true and coa.linked_party_id is null and coa.party_type in ('Customer','Other') and (lower(trim(coa.ledger_name))=lower(trim(p.customer_name)) or (nullif(trim(p.gstin),'') is not null and upper(trim(coa.gstin))=upper(trim(p.gstin)))) limit 1;
    if exists(select 1 from public.chart_of_accounts coa where coa.id=v_ledger_id and (round(coalesce(coa.opening_balance,0),2)<>round(coalesce(p.opening_balance,0),2) or coalesce(coa.opening_balance_type,'Debit')<>coalesce(p.opening_balance_type,'Debit'))) then raise exception 'Existing customer ledger balance mismatch for party %. Manual review required.',p.id; end if;
    update public.chart_of_accounts set ledger_name=p.customer_name,ledger_code=v_code::text,group_id=v_group,party_type='Customer',linked_party_id=p.id,gst_applicable=coalesce(p.gst_registered,false),gstin=p.gstin where company_id=c.id and id=v_ledger_id;
   else
    insert into public.chart_of_accounts(company_id,ledger_name,ledger_code,group_id,opening_balance,opening_balance_type,party_type,linked_party_id,gst_applicable,gstin,description,is_active)
    values(c.id,p.customer_name,v_code::text,v_group,coalesce(p.opening_balance,0),coalesce(p.opening_balance_type,'Debit'),'Customer',p.id,coalesce(p.gst_registered,false),p.gstin,'Backfilled party ledger',true)
    returning id into v_ledger_id;
   end if;
   update public.customers set ledger_id=v_ledger_id,ledger_code=v_code::text where id=p.id and company_id=c.id;
  end loop;
  select id into v_group from public.account_groups where company_id=c.id and lower(group_name)='sundry creditors' and account_nature='Liability' and is_active=true limit 1;
  if v_group is null and exists(select 1 from public.vendors where company_id=c.id and ledger_id is null) then raise exception 'Sundry Creditors group missing for company %',c.id; end if;
  if v_group is not null and not exists(select 1 from public.account_groups creditor join public.account_groups parent on parent.company_id=creditor.company_id and parent.id=creditor.parent_group_id where creditor.company_id=c.id and creditor.id=v_group and creditor.account_nature='Liability' and parent.account_nature='Liability' and parent.parent_group_id is null and creditor.is_active=true and parent.is_active=true) then raise exception 'Sundry Creditors group hierarchy invalid for company %',c.id; end if;
  select range_start,range_end into v_start,v_end from public.party_ledger_code_settings where company_id=c.id and party_role='supplier';
  v_start:=coalesce(v_start,210001);v_end:=coalesce(v_end,219999);
  select coalesce(max(ledger_code::bigint),v_start-1) into v_code from public.chart_of_accounts where company_id=c.id and ledger_code ~ '^[0-9]+$' and ledger_code::bigint between v_start and v_end;
  for p in select id,vendor_name,gstin,gst_registered,opening_balance,opening_balance_type from public.vendors where company_id=c.id and ledger_id is null order by created_at nulls last,id loop
   v_code:=v_code+1;
   if v_code>v_end then raise exception 'Supplier ledger code range exhausted for company %',c.id; end if;
   if exists(select 1 from public.chart_of_accounts where company_id=c.id and ledger_code=v_code::text) then raise exception 'Supplier ledger code collision % for company %',v_code,c.id; end if;
   select count(*) into v_match_count from public.chart_of_accounts coa where coa.company_id=c.id and coa.is_active=true and coa.linked_party_id is null and coa.party_type in ('Supplier','Other') and (lower(trim(coa.ledger_name))=lower(trim(p.vendor_name)) or (nullif(trim(p.gstin),'') is not null and upper(trim(coa.gstin))=upper(trim(p.gstin))));
   if v_match_count>1 then raise exception 'Ambiguous existing supplier ledgers for party %. Manual review required.',p.id; end if;
   if v_match_count=1 then
    select id into v_ledger_id from public.chart_of_accounts coa where coa.company_id=c.id and coa.is_active=true and coa.linked_party_id is null and coa.party_type in ('Supplier','Other') and (lower(trim(coa.ledger_name))=lower(trim(p.vendor_name)) or (nullif(trim(p.gstin),'') is not null and upper(trim(coa.gstin))=upper(trim(p.gstin)))) limit 1;
    if exists(select 1 from public.chart_of_accounts coa where coa.id=v_ledger_id and (round(coalesce(coa.opening_balance,0),2)<>round(coalesce(p.opening_balance,0),2) or coalesce(coa.opening_balance_type,'Credit')<>coalesce(p.opening_balance_type,'Credit'))) then raise exception 'Existing supplier ledger balance mismatch for party %. Manual review required.',p.id; end if;
    update public.chart_of_accounts set ledger_name=p.vendor_name,ledger_code=v_code::text,group_id=v_group,party_type='Supplier',linked_party_id=p.id,gst_applicable=coalesce(p.gst_registered,false),gstin=p.gstin where company_id=c.id and id=v_ledger_id;
   else
    insert into public.chart_of_accounts(company_id,ledger_name,ledger_code,group_id,opening_balance,opening_balance_type,party_type,linked_party_id,gst_applicable,gstin,description,is_active)
    values(c.id,p.vendor_name,v_code::text,v_group,coalesce(p.opening_balance,0),coalesce(p.opening_balance_type,'Credit'),'Supplier',p.id,coalesce(p.gst_registered,false),p.gstin,'Backfilled party ledger',true)
    returning id into v_ledger_id;
   end if;
   update public.vendors set ledger_id=v_ledger_id,ledger_code=v_code::text where id=p.id and company_id=c.id;
  end loop;
 end loop;
end $$;
