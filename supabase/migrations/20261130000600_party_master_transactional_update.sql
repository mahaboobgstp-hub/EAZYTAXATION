-- Transactional master update: party fields and linked COA fields stay synchronized.
create or replace function public.update_party_with_ledger(p_company_id uuid,p_party_role text,p_party_id uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare
 v_table text; v_name_column text; v_ledger_id uuid; v_name text; v_gstin text; v_gst_registered boolean; v_updated jsonb; v_set_sql text;
begin
 if p_company_id is null or p_party_role not in ('customer','supplier') or p_party_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Company, role, party and payload are required'; end if;
 if not exists(select 1 from public.companies where id=p_company_id and owner_user_id=auth.uid()) then raise exception 'Company access denied'; end if;
 perform pg_advisory_xact_lock(hashtext(p_company_id::text||':party_master'));
 if p_party_role='customer' then v_table:='customers';v_name_column:='customer_name'; else v_table:='vendors';v_name_column:='vendor_name';end if;
 if nullif(trim(p_payload->>v_name_column),'') is null then raise exception 'Party name is required'; end if;
 if nullif(trim(p_payload->>'gstin'),'') is not null then
  if p_party_role='customer' and exists(select 1 from public.customers where company_id=p_company_id and id<>p_party_id and upper(regexp_replace(coalesce(gstin,''),'[^A-Za-z0-9]','','g'))=upper(regexp_replace(p_payload->>'gstin','[^A-Za-z0-9]','','g'))) then raise exception 'GSTIN already exists for another customer in this company.';
  elsif p_party_role='supplier' and exists(select 1 from public.vendors where company_id=p_company_id and id<>p_party_id and upper(regexp_replace(coalesce(gstin,''),'[^A-Za-z0-9]','','g'))=upper(regexp_replace(p_payload->>'gstin','[^A-Za-z0-9]','','g'))) then raise exception 'GSTIN already exists for another supplier in this company.';
  end if;
 end if;
 v_set_sql:=(
  select string_agg(format('%I = p.%I',column_name,column_name),', ' order by ordinal_position)
  from information_schema.columns
  where table_schema='public' and table_name=v_table
    and column_name in (select jsonb_object_keys(p_payload))
    and column_name not in ('id','company_id','ledger_id','ledger_code','opening_balance','opening_balance_type','created_at'));

 if v_set_sql is null then raise exception 'No editable fields supplied'; end if;
 if p_party_role='customer' then
  execute format('update public.customers c set %s from jsonb_populate_record(null::public.customers,$1) p where c.id=$2 and c.company_id=$3 returning c.ledger_id,c.customer_name,c.gstin,c.gst_registered',v_set_sql)
    into v_ledger_id,v_name,v_gstin,v_gst_registered using p_payload,p_party_id,p_company_id;
 else
  execute format('update public.vendors c set %s from jsonb_populate_record(null::public.vendors,$1) p where c.id=$2 and c.company_id=$3 returning c.ledger_id,c.vendor_name,c.gstin,c.gst_registered',v_set_sql)
    into v_ledger_id,v_name,v_gstin,v_gst_registered using p_payload,p_party_id,p_company_id;
 end if;
 if v_name is null then raise exception 'Party not found in selected company'; end if;
 if v_ledger_id is not null then
  update public.chart_of_accounts set ledger_name=v_name,gstin=v_gstin,gst_applicable=coalesce(v_gst_registered,false),updated_at=now()
  where company_id=p_company_id and id=v_ledger_id and linked_party_id=p_party_id;
  if not found then raise exception 'Linked ledger mismatch; party update rolled back'; end if;
 end if;
 if p_party_role='customer' then select to_jsonb(c) into v_updated from public.customers c where id=p_party_id and company_id=p_company_id;
 else select to_jsonb(v) into v_updated from public.vendors v where id=p_party_id and company_id=p_company_id; end if;
 return v_updated;
end;
$$;
revoke all on function public.update_party_with_ledger(uuid,text,uuid,jsonb) from public;
grant execute on function public.update_party_with_ledger(uuid,text,uuid,jsonb) to authenticated;
