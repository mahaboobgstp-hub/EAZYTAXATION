-- Bank receipt keyword recognition and optional auto-post rules
create table if not exists public.bank_receipt_keyword_rules (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  keyword text not null,
  normalized_keyword text not null,
  match_type text not null default 'contains' check (match_type in ('contains','exact')),
  customer_ledger_id uuid not null references public.chart_of_accounts(id),
  mode text not null default 'recognize_only' check (mode in ('recognize_only','recognize_and_post')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(company_id,normalized_keyword)
);
alter table public.bank_receipt_keyword_rules enable row level security;
drop policy if exists "Company users manage bank receipt keyword rules" on public.bank_receipt_keyword_rules;
drop policy if exists bank_receipt_keyword_rules_owner_access on public.bank_receipt_keyword_rules;
drop policy if exists bank_receipt_keyword_rules_assigned_read on public.bank_receipt_keyword_rules;
drop policy if exists bank_receipt_keyword_rules_assigned_write on public.bank_receipt_keyword_rules;
drop policy if exists bank_receipt_keyword_rules_ca_read on public.bank_receipt_keyword_rules;
drop policy if exists bank_receipt_keyword_rules_ca_write on public.bank_receipt_keyword_rules;
create policy bank_receipt_keyword_rules_owner_access on public.bank_receipt_keyword_rules
for all to authenticated using (private.is_company_owner(company_id)) with check (private.is_company_owner(company_id));
create policy bank_receipt_keyword_rules_assigned_read on public.bank_receipt_keyword_rules
for select to authenticated using (private.has_company_user_permission(company_id, 'banking', false));
create policy bank_receipt_keyword_rules_assigned_write on public.bank_receipt_keyword_rules
for all to authenticated using (private.has_company_user_permission(company_id, 'banking', true)) with check (private.has_company_user_permission(company_id, 'banking', true));
create policy bank_receipt_keyword_rules_ca_read on public.bank_receipt_keyword_rules
for select to authenticated using (private.has_ca_company_access(company_id, false));
create policy bank_receipt_keyword_rules_ca_write on public.bank_receipt_keyword_rules
for all to authenticated using (private.has_ca_company_access(company_id, true)) with check (private.has_ca_company_access(company_id, true));
grant select,insert,update,delete on public.bank_receipt_keyword_rules to authenticated;
create index if not exists bank_receipt_keyword_rules_company_active_idx on public.bank_receipt_keyword_rules(company_id,is_active);
