import { supabase } from "../supabase/supabaseClient";
import { postSalesInvoice, getCompanyDefaultSalesLedger } from "./sourceVoucherPostingService";

export async function getCustomersForDropdown(companyId) {
  const { data, error } = await supabase
    .from("customers")
    .select("id, customer_name, state, address, gstin")
    .eq("company_id", companyId)
    .order("customer_name, state");

  if (error) throw error;
  return data;
}
export async function getCompaniesForDropdown() {

    const { data, error } =
        await supabase
            .from("companies")
            .select("id, company_name, state")
            .order("company_name");

    if (error) throw error;

    return data;
}
export async function getItemsForDropdown(companyId) {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .eq("company_id", companyId)
    .order("item_name");

  if (error) throw error;
  return data;
}

export async function generateInvoiceNumber(companyId, invoiceDate, reserve = false) {
  if (!companyId) throw new Error("Select a company before generating an invoice number.");
  const { data, error } = await supabase.rpc("sales_invoice_number", {
    p_company_id: companyId,
    p_invoice_date: invoiceDate || new Date().toISOString().slice(0, 10),
    p_reserve: reserve
  });
  if (error) throw error;
  return data;
}

async function ensureUniqueSalesInvoiceNumber(companyId, invoiceNo, excludeId = null) {
  const normalized = String(invoiceNo || "").trim();
  if (!normalized) throw new Error("Enter an invoice number.");
  let query = supabase.from("sales_invoices").select("id").eq("company_id", companyId).eq("invoice_no", normalized).eq("is_deleted", false);
  if (excludeId) query = query.neq("id", excludeId);
  const { data, error } = await query.limit(1);
  if (error) throw error;
  if (data?.length) throw new Error("Invoice number " + normalized + " is already used in this company. Enter a unique invoice number.");
}

export async function saveSalesInvoice(invoiceHeader, invoiceItems) {
    await ensureUniqueSalesInvoiceNumber(invoiceHeader.company_id, invoiceHeader.invoice_no);
    let header = { ...invoiceHeader };
    if (header.company_id && header.customer_id) {
      const { data: customer, error: customerError } = await supabase.from("customers").select("default_sales_ledger_id,ledger_id").eq("company_id", header.company_id).eq("id", header.customer_id).maybeSingle();
      if (customerError) throw customerError;
      if (customer?.default_sales_ledger_id) {
        header.sales_ledger_id = customer.default_sales_ledger_id;
        header.accounting_classification_status = "Categorized";
      } else {
        try {
          const companySalesLedger = await getCompanyDefaultSalesLedger(header.company_id);
          header.sales_ledger_id = companySalesLedger.id;
          header.accounting_classification_status = "Categorized";
        } catch (ledgerResolutionError) {
          // Posting service records the actionable failure without blocking invoice creation.
        }
      }
    }
    const { data: headerData, error: headerError } = await supabase
        .from("sales_invoices")
        .insert([header])
        .select();
    
    if (headerError) {
        throw headerError;
    }

    const invoiceId =
        headerData[0].id;

    const itemsToInsert = invoiceItems.map((item, index) => ({
  invoice_id: invoiceId,
  line_no: index + 1,

  item_id: item.item_id || null,
  item_name: item.item_name,
  particulars: item.item_name,
  hsn_sac: item.hsn_sac,
  unit: item.unit,

  qty: Number(item.qty || 0),
  rate: Number(item.rate || 0),
  gst_rate: Number(item.gst_rate || 0),
  amount: Number(item.amount || 0),

  cess_rate: Number(item.cess_rate || 0),
  cess_amount: Number(item.cess_amount || 0),
  additional_cess_rate: Number(item.additional_cess_rate || 0),
  additional_cess_amount: Number(item.additional_cess_amount || 0),
  tax_inclusive: Boolean(item.tax_inclusive)
}));

    const { error: itemError } =
        await supabase
            .from("sales_invoice_items")
            .insert(itemsToInsert);

    if (itemError) {
        throw itemError;
    }

    try { await postSalesInvoice(header.company_id, { ...header, id: invoiceId }); }
    catch (postingError) { await supabase.from("sales_invoices").update({ accounting_status: "Posting Error", accounting_message: postingError.message }).eq("company_id", header.company_id).eq("id", invoiceId); }
    return invoiceId;
}

export async function getSalesInvoices(companyId) {
  const { data, error } = await supabase
    .from("sales_invoices")
    .select("*")
    .eq("company_id", companyId)
    .eq("is_deleted", false)
    .order("invoice_date", { ascending: false });

  if (error) throw error;
  return data;
}
export async function getSalesInvoiceById(
    invoiceId
) {

    const { data, error } =
        await supabase
            .from("sales_invoices")
            .select("*")
            .eq("id", invoiceId)
            .single();

    if (error) throw error;

    return data;
}

export async function getSalesInvoiceItems(
    invoiceId
) {

    const { data, error } =
        await supabase
            .from("sales_invoice_items")
            .select("*")
            .eq("invoice_id", invoiceId)
            .order("line_no");

    if (error) throw error;

    return data;
}
export async function updateSalesInvoice(
    invoiceId,
    invoiceHeader,
    invoiceItems
) {
    await ensureUniqueSalesInvoiceNumber(invoiceHeader.company_id, invoiceHeader.invoice_no, invoiceId);

    const { error: headerError } =
        await supabase
            .from("sales_invoices")
            .update({
                ...invoiceHeader,
                updated_at: new Date()
            })
            .eq("id", invoiceId);

    if (headerError) {
        throw headerError;
    }

    const { error: deleteError } =
        await supabase
            .from("sales_invoice_items")
            .delete()
            .eq("invoice_id", invoiceId);

    if (deleteError) {
        throw deleteError;
    }

    const itemsToInsert = invoiceItems.map((item, index) => ({
  invoice_id: invoiceId,
  line_no: index + 1,

  item_id: item.item_id || null,
  item_name: item.item_name,
  particulars: item.item_name,
  hsn_sac: item.hsn_sac,
  unit: item.unit,

  qty: Number(item.qty || 0),
  rate: Number(item.rate || 0),
  gst_rate: Number(item.gst_rate || 0),
  amount: Number(item.amount || 0),

  cess_rate: Number(item.cess_rate || 0),
  cess_amount: Number(item.cess_amount || 0),
  additional_cess_rate: Number(item.additional_cess_rate || 0),
  additional_cess_amount: Number(item.additional_cess_amount || 0),
  tax_inclusive: Boolean(item.tax_inclusive)
}));

    const { error: itemError } =
        await supabase
            .from("sales_invoice_items")
            .insert(itemsToInsert);

    if (itemError) {
        throw itemError;
    }

    return true;
}

export async function deleteSalesInvoice(
    invoiceId
) {

    const { error } =
        await supabase
            .from("sales_invoices")
            .update({
                is_deleted: true,
                updated_at: new Date()
            })
            .eq("id", invoiceId);

    if (error) {
        throw error;
    }

    return true;
}

