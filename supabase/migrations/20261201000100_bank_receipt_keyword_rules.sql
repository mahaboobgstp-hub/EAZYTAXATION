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
create policy "Company users manage bank receipt keyword rules" on public.bank_receipt_keyword_rules
for all using (exists(select 1 from public.companies c where c.id=bank_receipt_keyword_rules.company_id and c.owner_user_id=auth.uid()))
with check (exists(select 1 from public.companies c where c.id=bank_receipt_keyword_rules.company_id and c.owner_user_id=auth.uid()));
grant select,insert,update,delete on public.bank_receipt_keyword_rules to authenticated;
create index if not exists bank_receipt_keyword_rules_company_active_idx on public.bank_receipt_keyword_rules(company_id,is_active);
