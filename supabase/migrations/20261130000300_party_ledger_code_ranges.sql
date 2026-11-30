-- Configurable party ledger-code ranges and atomic allocation.
create table if not exists public.party_ledger_code_settings (
 company_id uuid not null references public.companies(id) on delete cascade,
 party_role text not null check(party_role in ('customer','supplier')),
 range_start bigint not null,
 range_end bigint not null,
 updated_at timestamptz not null default now(),
 primary key(company_id,party_role),
 check(range_start>0 and range_end>=range_start)
);
alter table public.party_ledger_code_settings enable row level security;
drop policy if exists party_ledger_code_settings_owner_all on public.party_ledger_code_settings;
create policy party_ledger_code_settings_owner_all on public.party_ledger_code_settings
 for all to authenticated using (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()))
 with check (exists(select 1 from public.companies c where c.id=company_id and c.owner_user_id=auth.uid()));
grant select,insert,update,delete on public.party_ledger_code_settings to authenticated;
insert into public.party_ledger_code_settings(company_id,party_role,range_start,range_end)
select id,'customer',110001,119999 from public.companies on conflict(company_id,party_role) do nothing;
insert into public.party_ledger_code_settings(company_id,party_role,range_start,range_end)
select id,'supplier',210001,219999 from public.companies on conflict(company_id,party_role) do nothing;
create or replace function public.create_party_with_ledger(p_company_id uuid,p_party_kind text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$

declare
  v_party_id uuid; v_ledger_id uuid; v_group_id uuid;
  v_main_group_id uuid; v_intermediate_group_id uuid; v_subgroup_id uuid;
  v_group_name text; v_group_code text; v_ledger_name text;
  v_prefix text; v_next integer; v_ledger_code text; v_party_code text;
  v_opening numeric(18,2); v_opening_side text; v_gstin text;
  v_party jsonb; v_accounting_enabled boolean; v_has_coa boolean; v_group_nature text;
begin
  if p_party_kind not in ('customer','vendor') then raise exception 'Party type must be customer or vendor'; end if;
  if p_company_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then raise exception 'Company and party payload are required'; end if;
  if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
  perform pg_advisory_xact_lock(hashtext(p_company_id::text || ':party_master'));
  select coalesce(accounting_enabled,false) into v_accounting_enabled from public.companies where id=p_company_id;
  select exists(select 1 from public.chart_of_accounts where company_id=p_company_id) into v_has_coa;
  v_accounting_enabled := v_accounting_enabled and v_has_coa;

  if p_party_kind='customer' then
    v_prefix:='11';v_ledger_name:=nullif(trim(p_payload->>'customer_name'),'');
    if v_ledger_name is null then raise exception 'Customer name is required'; end if;
    v_opening:=coalesce(nullif(p_payload->>'opening_balance','')::numeric,0);
    v_opening_side:=coalesce(nullif(p_payload->>'opening_balance_type',''),'Debit');
    v_gstin:=nullif(upper(regexp_replace(p_payload->>'gstin','[^A-Za-z0-9]','','g')),'');
  else
    v_prefix:='21';v_ledger_name:=nullif(trim(p_payload->>'vendor_name'),'');
    if v_ledger_name is null then raise exception 'Vendor name is required'; end if;
    v_opening:=coalesce(nullif(p_payload->>'opening_balance','')::numeric,0);
    v_opening_side:=coalesce(nullif(p_payload->>'opening_balance_type',''),'Credit');
    v_gstin:=nullif(upper(regexp_replace(p_payload->>'gstin','[^A-Za-z0-9]','','g')),'');
  end if;
  if v_opening<0 or v_opening_side not in ('Debit','Credit') then raise exception 'Opening balance or balance type is invalid'; end if;
  if v_gstin is not null then
    if exists(select 1 from public.customers where company_id=p_company_id and upper(regexp_replace(coalesce(gstin,''),'[^A-Za-z0-9]','','g'))=v_gstin)
       or exists(select 1 from public.vendors where company_id=p_company_id and upper(regexp_replace(coalesce(gstin,''),'[^A-Za-z0-9]','','g'))=v_gstin) then
      raise exception 'GSTIN already exists in this company. Review the existing party before creating a duplicate.';
    end if;
  end if;

  if p_party_kind='customer' then
    v_party_code:=coalesce(nullif(trim(p_payload->>'customer_code'),''),'CUST-'||substr(md5(gen_random_uuid()::text),1,8));
    insert into public.customers select (jsonb_populate_record(null::public.customers,p_payload||jsonb_build_object('company_id',p_company_id,'customer_code',v_party_code,'created_at',now()))).* returning id into v_party_id;
    select to_jsonb(c) into v_party from public.customers c where id=v_party_id and company_id=p_company_id;
  else
    v_party_code:=coalesce(nullif(trim(p_payload->>'vendor_code'),''),'VEND-'||substr(md5(gen_random_uuid()::text),1,8));
    insert into public.vendors select (jsonb_populate_record(null::public.vendors,p_payload||jsonb_build_object('company_id',p_company_id,'vendor_code',v_party_code,'created_at',now()))).* returning id into v_party_id;
    select to_jsonb(v) into v_party from public.vendors v where id=v_party_id and company_id=p_company_id;
  end if;

  if not v_accounting_enabled then return v_party; end if;
  v_main_group_id:=nullif(p_payload->>'main_group_id','')::uuid;
  v_intermediate_group_id:=nullif(p_payload->>'intermediate_group_id','')::uuid;
  v_subgroup_id:=nullif(p_payload->>'subgroup_id','')::uuid;
  if v_main_group_id is null and v_intermediate_group_id is null and v_subgroup_id is null then return v_party; end if;
  if v_main_group_id is null then raise exception 'Select a main account group.'; end if;
  select account_nature into v_group_nature from public.account_groups where company_id=p_company_id and id=v_main_group_id and parent_group_id is null and is_active=true;
  if v_group_nature is null then raise exception 'Selected main group is invalid for this company.'; end if;
  if (p_party_kind='customer' and v_group_nature<>'Asset') or (p_party_kind='vendor' and v_group_nature<>'Liability') then raise exception 'Select a main group compatible with the party type.'; end if;
  v_group_id:=v_main_group_id;
  if v_intermediate_group_id is not null then
    if not exists(select 1 from public.account_groups where company_id=p_company_id and id=v_intermediate_group_id and parent_group_id=v_main_group_id and is_active=true and account_nature=v_group_nature) then raise exception 'Intermediate group does not belong to the selected main group or has an incompatible nature.'; end if;
    v_group_id:=v_intermediate_group_id;
  end if;
  if v_subgroup_id is not null then
    if v_intermediate_group_id is null or not exists(select 1 from public.account_groups where company_id=p_company_id and id=v_subgroup_id and parent_group_id=v_intermediate_group_id and is_active=true and account_nature=v_group_nature) then raise exception 'Subgroup does not belong to the selected intermediate group or has an incompatible nature.'; end if;
    v_group_id:=v_subgroup_id;
  end if;

  if p_party_kind='customer' then
    select coalesce(max(ledger_code::bigint),0)+1 into v_next from public.chart_of_accounts where company_id=p_company_id and ledger_code ~ '^[0-9]+
  insert into public.chart_of_accounts(company_id,ledger_name,ledger_code,group_id,parent_ledger_id,ledger_level,is_posting_enabled,opening_balance,opening_balance_type,party_type,linked_party_id,gst_applicable,gstin,description,is_active)
  values(p_company_id,v_ledger_name,v_ledger_code,v_group_id,null,'Main Ledger',true,v_opening,v_opening_side,
    case when p_party_kind='customer' then 'Customer' else 'Supplier' end,v_party_id,
    coalesce((p_payload->>'gst_registered')::boolean,false),v_gstin,'Auto-created party ledger',true)
  returning id into v_ledger_id;
  if p_party_kind='customer' then
    update public.customers set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(c) into v_party from public.customers c where id=v_party_id and company_id=p_company_id;
  else
    update public.vendors set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(v) into v_party from public.vendors v where id=v_party_id and company_id=p_company_id;
  end if;
  return v_party;
end;
 and ledger_code::bigint between coalesce((select range_start from public.party_ledger_code_settings where company_id=p_company_id and party_role='customer'),110001) and coalesce((select range_end from public.party_ledger_code_settings where company_id=p_company_id and party_role='customer'),119999);
    v_next:=greatest(v_next,coalesce((select range_start from public.party_ledger_code_settings where company_id=p_company_id and party_role='customer'),110001));
  else
    select coalesce(max(ledger_code::bigint),0)+1 into v_next from public.chart_of_accounts where company_id=p_company_id and ledger_code ~ '^[0-9]+
  insert into public.chart_of_accounts(company_id,ledger_name,ledger_code,group_id,parent_ledger_id,ledger_level,is_posting_enabled,opening_balance,opening_balance_type,party_type,linked_party_id,gst_applicable,gstin,description,is_active)
  values(p_company_id,v_ledger_name,v_ledger_code,v_group_id,null,'Main Ledger',true,v_opening,v_opening_side,
    case when p_party_kind='customer' then 'Customer' else 'Supplier' end,v_party_id,
    coalesce((p_payload->>'gst_registered')::boolean,false),v_gstin,'Auto-created party ledger',true)
  returning id into v_ledger_id;
  if p_party_kind='customer' then
    update public.customers set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(c) into v_party from public.customers c where id=v_party_id and company_id=p_company_id;
  else
    update public.vendors set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(v) into v_party from public.vendors v where id=v_party_id and company_id=p_company_id;
  end if;
  return v_party;
end;
 and ledger_code::bigint between coalesce((select range_start from public.party_ledger_code_settings where company_id=p_company_id and party_role='supplier'),210001) and coalesce((select range_end from public.party_ledger_code_settings where company_id=p_company_id and party_role='supplier'),219999);
    v_next:=greatest(v_next,coalesce((select range_start from public.party_ledger_code_settings where company_id=p_company_id and party_role='supplier'),210001));
  end if;
  if p_party_kind='customer' and v_next>coalesce((select range_end from public.party_ledger_code_settings where company_id=p_company_id and party_role='customer'),119999) then raise exception 'Customer ledger code range exhausted. Configure a larger range before creating another customer.';
  elsif p_party_kind='vendor' and v_next>coalesce((select range_end from public.party_ledger_code_settings where company_id=p_company_id and party_role='supplier'),219999) then raise exception 'Supplier ledger code range exhausted. Configure a larger range before creating another supplier.';
  end if;
  v_ledger_code:=v_next::text;
  insert into public.chart_of_accounts(company_id,ledger_name,ledger_code,group_id,parent_ledger_id,ledger_level,is_posting_enabled,opening_balance,opening_balance_type,party_type,linked_party_id,gst_applicable,gstin,description,is_active)
  values(p_company_id,v_ledger_name,v_ledger_code,v_group_id,null,'Main Ledger',true,v_opening,v_opening_side,
    case when p_party_kind='customer' then 'Customer' else 'Supplier' end,v_party_id,
    coalesce((p_payload->>'gst_registered')::boolean,false),v_gstin,'Auto-created party ledger',true)
  returning id into v_ledger_id;
  if p_party_kind='customer' then
    update public.customers set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(c) into v_party from public.customers c where id=v_party_id and company_id=p_company_id;
  else
    update public.vendors set ledger_id=v_ledger_id,ledger_code=v_ledger_code where id=v_party_id and company_id=p_company_id;
    select to_jsonb(v) into v_party from public.vendors v where id=v_party_id and company_id=p_company_id;
  end if;
  return v_party;
end;

$$;
revoke all on function public.create_party_with_ledger(uuid,text,jsonb) from public;
grant execute on function public.create_party_with_ledger(uuid,text,jsonb) to authenticated;
