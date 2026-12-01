import { supabase } from "../supabase/supabaseClient";

export const normalizeBankReceiptKeyword = value =>
  String(value || "").toUpperCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]+/g, " ").trim().replace(/\s+/g, " ");

export async function getBankReceiptKeywordRules(companyId) {
  if (!companyId) throw new Error("Select a company first.");
  const { data, error } = await supabase.from("bank_receipt_keyword_rules").select("*")
    .eq("company_id", companyId).eq("is_active", true).order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveBankReceiptKeywordRule(companyId, keyword, ledgerId, mode = "recognize_only", matchType = "contains") {
  const normalized = normalizeBankReceiptKeyword(keyword);
  if (!companyId || !normalized || normalized.length < 3) throw new Error("Company and a keyword of at least 3 characters are required.");
  if (!ledgerId) throw new Error("Select a customer ledger.");
  if (!["recognize_only", "recognize_and_post"].includes(mode)) throw new Error("Invalid recognition mode.");
  const { data: ledger, error: ledgerError } = await supabase.from("chart_of_accounts")
    .select("id,ledger_name,party_type,linked_party_id,is_active").eq("company_id", companyId).eq("id", ledgerId).eq("is_active", true).maybeSingle();
  if (ledgerError) throw ledgerError;
  if (!ledger) throw new Error("Selected ledger is not active in this company.");
  const { data: customerRows, error: customerError } = await supabase.from("customers").select("ledger_id").eq("company_id", companyId).eq("ledger_id", ledgerId).limit(1);
  if (customerError) throw customerError;
  if (!customerRows?.length) throw new Error("The selected ledger is not linked to a customer in this company.");
  const payload = { company_id: companyId, keyword: String(keyword).trim(), normalized_keyword: normalized, match_type: matchType, customer_ledger_id: ledgerId, mode, is_active: true, updated_at: new Date().toISOString() };
  const { data, error } = await supabase.from("bank_receipt_keyword_rules")
    .upsert(payload, { onConflict: "company_id,normalized_keyword" }).select().single();
  if (error) throw error;
  return data;
}

export function matchBankReceiptKeyword(description, rules = []) {
  const normalizedDescription = normalizeBankReceiptKeyword(description);
  if (!normalizedDescription) return null;
  const matchingRules = [];
  for (const rule of rules || []) {
    if (rule.is_active === false) continue;
    const keyword = normalizeBankReceiptKeyword(rule.keyword);
    if (keyword.length < 3) continue;
    const matched = rule.match_type === "exact"
      ? normalizedDescription === keyword
      : normalizedDescription.includes(keyword);
    if (matched) matchingRules.push({ rule, keyword });
  }
  matchingRules.sort((a, b) => b.keyword.length - a.keyword.length);
  if (!matchingRules.length) return null;
  if (matchingRules.length > 1 && matchingRules[0].keyword.length === matchingRules[1].keyword.length) return null;
  return matchingRules[0].rule;
}
