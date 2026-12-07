import { supabase } from "../supabase/supabaseClient";

export async function getCompanyDefaultSalesLedger(companyId) {
  if (!companyId) throw new Error("Select a company before resolving the default sales ledger.");
  const { data, error } = await supabase.from("chart_of_accounts")
    .select("id,ledger_name,ledger_code")
    .eq("company_id", companyId)
    .eq("is_active", true);
  if (error) throw error;
  const ledgers = data || [];
  const exactSales = ledgers.filter(l => String(l.ledger_name || "").trim().toLowerCase() === "sales");
  if (exactSales.length === 1) return exactSales[0];
  if (exactSales.length > 1) throw new Error("Multiple active ledgers named Sales found.");
  const preferred = ledgers.filter(l => /sales\s*(income|account|revenue)|\b(revenue from sales|sales revenue)\b/i.test(l.ledger_name || ""));
  if (preferred.length === 1) return preferred[0];
  if (preferred.length > 1) throw new Error("Multiple active sales income ledgers found.");
  const candidates = ledgers.filter(l => /\bsales\b/i.test(l.ledger_name || "") && !/(cgst|sgst|igst|cess|tax)/i.test(l.ledger_name || ""));
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) throw new Error("Multiple active sales ledgers found. Set a clear default sales ledger.");
  throw new Error("No active Sales ledger found in Chart of Accounts.");
}

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

async function findLedger(companyId, patterns) {
  const { data, error } = await supabase.from("chart_of_accounts")
    .select("id,ledger_name").eq("company_id", companyId).eq("is_active", true);
  if (error) throw error;
  return (data || []).find(row => patterns.some(pattern => pattern.test(row.ledger_name))) || null;
}

async function requireLedger(companyId, patterns, label) {
  const ledger = await findLedger(companyId, patterns);
  if (!ledger) throw new Error("Missing " + label + " ledger in Chart of Accounts. Configure it before posting.");
  return ledger;
}

async function postVoucher({ companyId, module, sourceId, type, date, ref, narration, lines }) {
  const debit = round2(lines.reduce((sum, line) => sum + round2(line.debit), 0));
  const credit = round2(lines.reduce((sum, line) => sum + round2(line.credit), 0));
  if (lines.length < 2 || debit <= 0 || Math.abs(debit - credit) > 0.001) {
    throw new Error("Posting rejected: voucher is not balanced (Dr " + debit + " / Cr " + credit + ").");
  }
  const { data, error } = await supabase.rpc("post_accounting_source_voucher", {
    p_company_id: companyId, p_source_module: module, p_source_record_id: sourceId,
    p_voucher_type: type, p_voucher_date: date, p_reference_number: ref || null,
    p_narration: narration, p_lines: lines
  });
  if (error) throw error;
  return data;
}

export async function postPurchaseInvoice(companyId, invoice) {
  if (!companyId || !invoice?.id) throw new Error("Company and purchase invoice are required.");
  if (invoice.accounting_voucher_id) return invoice.accounting_voucher_id;
  const { data: invoiceItems, error: itemsError } = await supabase.from("purchase_invoice_items").select("purchase_ledger_id,taxable_value,item_name").eq("invoice_id", invoice.id).order("line_no");
  if (itemsError) throw itemsError;
  const hasAllItemMappings = (invoiceItems||[]).length>0 && (invoiceItems||[]).every(item=>item.purchase_ledger_id);
  if (!invoice.purchase_ledger_id && !hasAllItemMappings) throw new Error("Assign purchase ledgers to all items or classify the invoice before posting.");
  const { data: vendor, error } = await supabase.from("vendors").select("ledger_id,vendor_name")
    .eq("company_id", companyId).eq("id", invoice.vendor_id).single();
  if (error) throw error;
  if (!vendor.ledger_id) throw new Error("Supplier has no linked payable ledger.");
  const lines = [];
  if (hasAllItemMappings) {
    const grouped = new Map();
    for (const item of invoiceItems) {
      const amount = round2(item.taxable_value);
      if (amount<=0) continue;
      grouped.set(item.purchase_ledger_id,(grouped.get(item.purchase_ledger_id)||0)+amount);
    }
    for (const [ledger_id,debit] of grouped) lines.push({ledger_id,debit:round2(debit),credit:0,narration:"Purchase items mapped to ledger"});
  } else {
    lines.push({ ledger_id: invoice.purchase_ledger_id, debit: round2(invoice.taxable), credit: 0, narration: "Purchase taxable value" });
  }
  const taxMappings = [
    ["cgst", [/input.*cgst/i, /cgst.*input/i, /central.*input.*tax/i]],
    ["sgst", [/input.*sgst/i, /sgst.*input/i, /state.*input.*tax/i]],
    ["igst", [/input.*igst/i, /igst.*input/i, /integrated.*input.*tax/i]]
  ];
  for (const [key, patterns] of taxMappings) {
    const amount = round2(invoice[key]);
    if (amount > 0) {
      const ledger = await requireLedger(companyId, patterns, "Input " + key.toUpperCase());
      lines.push({ ledger_id: ledger.id, debit: amount, credit: 0, narration: "Input GST " + key.toUpperCase() });
    }
  }
  const purchaseCess = round2(invoice.cess || invoice.cess_amount);
  if (purchaseCess > 0) {
    const cessLedger = await requireLedger(companyId, [/input.*cess/i, /cess.*input/i], "Input Cess");
    lines.push({ ledger_id: cessLedger.id, debit: purchaseCess, credit: 0, narration: "Input Cess" });
  }
  lines.push({ ledger_id: vendor.ledger_id, debit: 0, credit: round2(invoice.grand_total), narration: "Supplier payable - " + vendor.vendor_name });
  const debitSum = round2(lines.reduce((sum, line) => sum + round2(line.debit), 0));
  const creditSum = round2(lines.reduce((sum, line) => sum + round2(line.credit), 0));
  const difference = round2(debitSum - creditSum);
  if (Math.abs(difference) > 0.001) {
    if (Math.abs(difference) > 1) throw new Error("Invoice tax and total differ by more than ₹1.00. Review the invoice totals before posting.");
    const roundOffLedger = await requireLedger(companyId, [/round.?off/i], "Round Off");
    lines.push({ ledger_id: roundOffLedger.id, debit: difference < 0 ? Math.abs(difference) : 0, credit: difference > 0 ? difference : 0, narration: "Purchase invoice rounding adjustment" });
  }
  const voucherId = await postVoucher({ companyId, module: "Purchase", sourceId: invoice.id, type: "Purchase", date: invoice.invoice_date, ref: invoice.supplier_invoice_no || invoice.invoice_no, narration: "Purchase " + (invoice.invoice_no || "") + " - " + vendor.vendor_name, lines });
  const { error: updateError } = await supabase.from("purchase_invoices").update({ accounting_status: "Posted", accounting_voucher_id: voucherId, accounting_message: null }).eq("company_id", companyId).eq("id", invoice.id);
  if (updateError) throw updateError;
  return voucherId;
}

export async function postSalesInvoice(companyId, invoice) {
  if (!companyId || !invoice?.id) throw new Error("Company and sales invoice are required.");
  if (invoice.accounting_voucher_id) return invoice.accounting_voucher_id;
  const salesLedger = invoice.sales_ledger_id ? { id: invoice.sales_ledger_id } : await getCompanyDefaultSalesLedger(companyId);
  const { data: customer, error } = await supabase.from("customers").select("ledger_id,customer_name")
    .eq("company_id", companyId).eq("id", invoice.customer_id).single();
  if (error) throw error;
  if (!customer.ledger_id) throw new Error("Customer has no linked receivable ledger.");
  const lines = [{ ledger_id: customer.ledger_id, debit: round2(invoice.total_amount), credit: 0, narration: "Customer receivable" }];
  const taxMappings = [
    ["cgst", [/output.*cgst/i, /cgst.*output/i, /central.*output.*tax/i]],
    ["sgst", [/output.*sgst/i, /sgst.*output/i, /state.*output.*tax/i]],
    ["igst", [/output.*igst/i, /igst.*output/i, /integrated.*output.*tax/i]]
  ];
  for (const [key, patterns] of taxMappings) {
    const amount = round2(invoice[key]);
    if (amount > 0) {
      const ledger = await requireLedger(companyId, patterns, "Output " + key.toUpperCase());
      lines.push({ ledger_id: ledger.id, debit: 0, credit: amount, narration: "Output GST " + key.toUpperCase() });
    }
  }
  lines.push({ ledger_id: salesLedger.id, debit: 0, credit: round2(invoice.taxable_value), narration: "Sales income" });
  const salesCess = round2(invoice.cess_amount);
  const salesAdditionalCess = round2(invoice.additional_cess_amount);
  if (salesCess > 0) { const cessLedger = await requireLedger(companyId, [/output.*cess/i, /cess.*output/i], "Output Cess"); lines.push({ ledger_id: cessLedger.id, debit: 0, credit: salesCess, narration: "Output Cess" }); }
  if (salesAdditionalCess > 0) { const additionalLedger = await requireLedger(companyId, [/additional.*cess/i, /cess.*additional/i], "Additional Cess"); lines.push({ ledger_id: additionalLedger.id, debit: 0, credit: salesAdditionalCess, narration: "Additional Output Cess" }); }
  const salesDebitSum = round2(lines.reduce((sum, line) => sum + round2(line.debit), 0));
  const salesCreditSum = round2(lines.reduce((sum, line) => sum + round2(line.credit), 0));
  const salesDifference = round2(salesDebitSum - salesCreditSum);
  if (Math.abs(salesDifference) > 0.001) {
    if (Math.abs(salesDifference) > 1) throw new Error("Sales invoice tax and total differ by more than ₹1.00. Review invoice totals before posting.");
    const roundOffLedger = await requireLedger(companyId, [/round.?off/i], "Round Off");
    lines.push({ ledger_id: roundOffLedger.id, debit: salesDifference < 0 ? Math.abs(salesDifference) : 0, credit: salesDifference > 0 ? salesDifference : 0, narration: "Sales invoice rounding adjustment" });
  }
  const voucherId = await postVoucher({ companyId, module: "Sales", sourceId: invoice.id, type: "Sales", date: invoice.invoice_date, ref: invoice.invoice_no, narration: "Sales " + (invoice.invoice_no || "") + " - " + customer.customer_name, lines });
  const { error: updateError } = await supabase.from("sales_invoices").update({ accounting_status: "Posted", accounting_voucher_id: voucherId, accounting_message: null, sales_ledger_id: salesLedger.id, accounting_classification_status: "Categorized" }).eq("company_id", companyId).eq("id", invoice.id);
  if (updateError) throw updateError;
  return voucherId;
}

const normalizeBankNarration = value => String(value || "").trim().toLowerCase().replace(/\\s+/g, " ");

// Conservative legacy-voucher matching: all four user-approved fields must match.
async function findExistingManualBankVouchers(companyId, line, bankLedgerId) {
  const amount = round2(line.amount);
  const description = normalizeBankNarration(line.narration);
  if (!line.statement_date || !description || amount <= 0 || !line.ledger_id || !bankLedgerId) return { matches: [], incomplete: true };
  const { data: vouchers, error: voucherError } = await supabase.from("accounting_vouchers")
    .select("id,voucher_date,narration,voucher_type,status,total_debit,total_credit")
    .eq("company_id", companyId).eq("voucher_date", line.statement_date)
    .eq("status", "Posted").in("voucher_type", ["Receipt", "Payment", "Journal", "Contra"]);
  if (voucherError) throw voucherError;
  const candidates = vouchers || [];
  if (!candidates.length) return { matches: [], incomplete: false };
  const ids = candidates.map(v => v.id);
  const { data: voucherLines, error: linesError } = await supabase.from("accounting_voucher_lines")
    .select("voucher_id,ledger_id,debit,credit,line_narration").eq("company_id", companyId).in("voucher_id", ids);
  if (linesError) throw linesError;
  const matches = candidates.filter(v => {
    const lines = (voucherLines || []).filter(x => x.voucher_id === v.id);
    const bankLine = lines.find(x => x.ledger_id === bankLedgerId && Math.abs(round2(Number(x.debit) || Number(x.credit)) - amount) <= 0.01);
    const counterpartLine = lines.find(x => x.ledger_id === line.ledger_id && Math.abs(round2(Number(x.debit) || Number(x.credit)) - amount) <= 0.01);
    const descriptionMatches = normalizeBankNarration(v.narration) === description || lines.some(x => x.ledger_id === line.ledger_id && normalizeBankNarration(x.line_narration) === description);
    return Boolean(bankLine && counterpartLine && descriptionMatches);
  });
  return { matches, incomplete: false };
}

export async function postBankStatementLine(companyId, line) {
  if (!companyId || !line?.id) throw new Error("Company and bank transaction are required.");
  if (line.matched_voucher_id) return line.matched_voucher_id;
  if (!line.ledger_id) throw new Error("Categorize the bank transaction to a counterpart ledger first.");
  const directorPurpose=String(line.category||"");
  const loanReceiptPurpose=directorPurpose==="Secured Loans"||directorPurpose==="Unsecured Loans";
  if(loanReceiptPurpose&&String(line.direction||"").toLowerCase()!=="credit"){
    throw new Error(directorPurpose+" can only be posted from a bank credit (loan receipt) transaction.");
  }
  if(loanReceiptPurpose&&!line.ledger_id){
    throw new Error("Select the corresponding "+(directorPurpose==="Secured Loans"?"secured":"unsecured")+" loan liability ledger before posting this loan receipt.");
  }
  if(directorPurpose==="Payment Reversal"&&String(line.direction||"").toLowerCase()!=="credit"){
    throw new Error("Payment Reversal can only be posted from a bank credit transaction.");
  }
  if(directorPurpose==="Payment Reversal"&&!line.ledger_id){
    throw new Error("Select the original payment's counterpart ledger to reverse the failed payment correctly.");
  }
  if(directorPurpose==="Advances Recovered from Directors"&&String(line.direction||"").toLowerCase()!=="credit"){
    throw new Error("Advances Recovered from Directors can only be posted from a bank credit transaction.");
  }
  if(directorPurpose==="Advances Paid to Directors"&&String(line.direction||"").toLowerCase()!=="debit"){
    throw new Error("Advances Paid to Directors can only be posted from a bank debit transaction.");
  }
  if(directorPurpose==="Advances Recovered from Directors"||directorPurpose==="Advances Paid to Directors"){
    const {data:directorLedger,error:directorLedgerError}=await supabase.from("chart_of_accounts").select("id,ledger_name,ledger_code").eq("company_id",companyId).eq("id",line.ledger_id).eq("is_active",true).maybeSingle();
    if(directorLedgerError)throw directorLedgerError;
    if(!directorLedger||String(directorLedger.ledger_code||"")!=="1102"||String(directorLedger.ledger_name||"").trim().toLowerCase()!=="advance to directors"){
      throw new Error("Director advance purposes must be mapped to the active Advance to Directors ledger (code 1102).");
    }
  }
  const { data: bank, error } = await supabase.from("bank_account_profiles").select("ledger_id,bank_name")
    .eq("company_id", companyId).eq("id", line.bank_account_id).single();
  if (error) throw error;
  if (!bank.ledger_id) throw new Error("Bank account has no linked ledger.");
  const duplicateCheck = await findExistingManualBankVouchers(companyId, line, bank.ledger_id);
  if (duplicateCheck.incomplete) {
    const { error: reviewError } = await supabase.from("bank_statement_lines").update({ classification_status: "Needs Review" }).eq("company_id", companyId).eq("id", line.id);
    if (reviewError) throw reviewError;
    throw new Error("Needs Review: date, description, amount, bank ledger and counterpart ledger are required for duplicate checking.");
  }
  if (duplicateCheck.matches.length > 1) {
    const { error: statusError } = await supabase.from("bank_statement_lines").update({ classification_status: "Check Duplicate" }).eq("company_id", companyId).eq("id", line.id);
    if (statusError) throw statusError;
    return { status: "Check Duplicate", voucherId: null };
  }
  if (duplicateCheck.matches.length === 1) {
    const existingVoucher = duplicateCheck.matches[0];
    const { error: matchedError } = await supabase.from("bank_statement_lines").update({ matched_voucher_id: existingVoucher.id, match_status: "Matched", matched_at: new Date().toISOString(), classification_status: "Journal Posted" }).eq("company_id", companyId).eq("id", line.id);
    if (matchedError) throw matchedError;
    return { status: "Journal Posted", voucherId: existingVoucher.id };
  }
  const amount = round2(line.amount);
  const isReceipt = line.direction === "Credit";
  const lines = isReceipt
    ? [{ ledger_id: bank.ledger_id, debit: amount, credit: 0, narration: "Bank receipt" }, { ledger_id: line.ledger_id, debit: 0, credit: amount, narration: line.narration || "Receipt counterpart" }]
    : [{ ledger_id: line.ledger_id, debit: amount, credit: 0, narration: line.narration || "Payment counterpart" }, { ledger_id: bank.ledger_id, debit: 0, credit: amount, narration: "Bank payment" }];
  const voucherId = await postVoucher({ companyId, module: "Bank", sourceId: line.id, type: isReceipt ? "Receipt" : "Payment", date: line.statement_date, ref: line.reference_number, narration: line.narration, lines });
  const { error: updateError } = await supabase.from("bank_statement_lines").update({ matched_voucher_id: voucherId, match_status: "Matched", matched_at: new Date().toISOString(), classification_status: "Posted" }).eq("company_id", companyId).eq("id", line.id);
  if (updateError) throw updateError;
  return { status: "Posted", voucherId };
}
