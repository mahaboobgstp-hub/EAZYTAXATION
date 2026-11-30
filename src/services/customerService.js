import {supabase} from "../supabase/supabaseClient";
const CUSTOMER_FIELDS = [
  "customer_name","legal_name","customer_code","customer_type","customer_group","constitution",
  "gst_registration_type","gstin","pan","gst_registered","place_of_supply","composition_scheme",
  "sez_customer","export_customer","deemed_export","tds_applicable","e_invoice_applicable",
  "opening_balance","opening_balance_type","credit_limit","credit_period_days","payment_terms",
  "default_sales_ledger","billing_address_line1","billing_address_line2","billing_city","billing_state",
  "billing_pin","billing_country","shipping_same_as_billing","shipping_address_line1","shipping_address_line2",
  "shipping_city","shipping_state","shipping_pin","shipping_country","contact_person","designation",
  "mobile","alternate_mobile","email","website","msme_udyam_number","industry_business","sales_person",
  "main_group_id","intermediate_group_id","subgroup_id","customer_tags","remarks","address","state","phone","is_active"
];
function sanitizeCustomerPayload(data={}) {
  return Object.fromEntries(CUSTOMER_FIELDS.filter(key => Object.prototype.hasOwnProperty.call(data,key)).map(key => [key,key==="gstin"?String(data[key]||"").toUpperCase():data[key]]));
}
export async function createCustomer(data,companyId){
  if(!companyId)throw new Error("Please select a Current Company.");
  const payload=sanitizeCustomerPayload(data);
  const {data:created,error}=await supabase.rpc("create_party_with_ledger",{p_company_id:companyId,p_party_kind:"customer",p_payload:payload});
  if(error)throw error;
  return created;
}
export async function getCustomers(companyId){if(!companyId)return[];const {data,error}=await supabase.from("customers").select("*").eq("company_id",companyId).order("customer_name");if(error)throw error;return data;}
export async function getCustomerById(customerId,companyId){if(!customerId||!companyId)throw new Error("Customer and company are required.");const {data,error}=await supabase.from("customers").select("*").eq("id",customerId).eq("company_id",companyId).single();if(error)throw error;return data;}
const EDITABLE_CUSTOMER_FIELDS = CUSTOMER_FIELDS.filter(key => !["opening_balance","opening_balance_type"].includes(key));
function requireCompany(companyId){if(!companyId)throw new Error("Please select a Current Company.");}
export async function updateCustomer(id,data,companyId){
  if(!id)throw new Error("Customer is required.");
  requireCompany(companyId);
  const payload=Object.fromEntries(EDITABLE_CUSTOMER_FIELDS.filter(key=>Object.prototype.hasOwnProperty.call(data,key)).map(key=>[key,key==="gstin"?String(data[key]||"").trim().toUpperCase():data[key]]));
  const {data:updated,error}=await supabase.rpc("update_party_with_ledger",{p_company_id:companyId,p_party_role:"customer",p_party_id:id,p_payload:payload});
  if(error)throw error;
  if(!updated)throw new Error("Customer not found in the selected company. No changes were made.");
  return updated;
}
export async function deactivateCustomer(id,companyId){
  if(!id)throw new Error("Customer is required.");
  requireCompany(companyId);
  const {data:updated,error}=await supabase.from("customers").update({is_active:false}).eq("id",id).eq("company_id",companyId).select("id").maybeSingle();
  if(error)throw error;
  if(!updated)throw new Error("Customer not found in the selected company.");
}
