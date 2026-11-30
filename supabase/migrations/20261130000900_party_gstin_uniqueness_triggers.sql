-- Enforce role-scoped GSTIN uniqueness at the database boundary while allowing legacy duplicate rows to remain untouched.
create or replace function public.enforce_customer_gstin_unique()
returns trigger language plpgsql security definer set search_path=public as $
declare v_gstin text;
begin
 v_gstin:=nullif(upper(regexp_replace(coalesce(new.gstin,''),'[^A-Za-z0-9]','','g')),'');
 if v_gstin is null then return new; end if;
 perform pg_advisory_xact_lock(hashtext(new.company_id::text||':customer_gstin:'||v_gstin));
 if tg_op='UPDATE' and new.company_id=old.company_id and v_gstin=nullif(upper(regexp_replace(coalesce(old.gstin,''),'[^A-Za-z0-9]','','g')),'') then return new; end if;
 if exists(select 1 from public.customers c where c.company_id=new.company_id and c.id is distinct from new.id and nullif(upper(regexp_replace(coalesce(c.gstin,''),'[^A-Za-z0-9]','','g')),'')=v_gstin) then
  raise exception 'GSTIN already exists for another customer in this company';
 end if;
 return new;
end $$;
drop trigger if exists customers_gstin_unique_role on public.customers;
create trigger customers_gstin_unique_role before insert or update of gstin,company_id on public.customers for each row execute function public.enforce_customer_gstin_unique();

create or replace function public.enforce_supplier_gstin_unique()
returns trigger language plpgsql security definer set search_path=public as $
declare v_gstin text;
begin
 v_gstin:=nullif(upper(regexp_replace(coalesce(new.gstin,''),'[^A-Za-z0-9]','','g')),'');
 if v_gstin is null then return new; end if;
 perform pg_advisory_xact_lock(hashtext(new.company_id::text||':supplier_gstin:'||v_gstin));
 if tg_op='UPDATE' and v_gstin=nullif(upper(regexp_replace(coalesce(old.gstin,''),'[^A-Za-z0-9]','','g')),'') then return new; end if;
 if exists(select 1 from public.vendors v where v.company_id=new.company_id and v.id is distinct from new.id and nullif(upper(regexp_replace(coalesce(v.gstin,''),'[^A-Za-z0-9]','','g')),'')=v_gstin) then
  raise exception 'GSTIN already exists for another supplier in this company';
 end if;
 return new;
end $$;
drop trigger if exists vendors_gstin_unique_role on public.vendors;
create trigger vendors_gstin_unique_role before insert or update of gstin,company_id on public.vendors for each row execute function public.enforce_supplier_gstin_unique();
