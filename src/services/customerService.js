import {supabase} from "../supabase/supabaseClient";
const CUSTOMER_FIELDS=[
 "customer_name","legal_name","customer_code","customer_type","customer_group","constitution",
 "gst_registration_type","gstin","pan","gst_registered","place_of_supply","composition_scheme",
 "sez_customer","export_customer","deemed_export","tds_applicable","e_invoice_applicable",
 "opening_balance","opening_balance_type","credit_limit","credit_period_days","payment_terms",
 "default_sales_ledger","billing_address_line1","billing_address_line2","billing_city","billing_state",
 "billing_pin","billing_country","shipping_same_as_billing","shipping_address_line1","shipping_address_line2",
 "shipping_city","shipping_state","shipping_pin","shipping_country","contact_person","designation","mobile",
 "alternate_mobile","email","website","msme_udyam_number","industry_business","sales_person","customer_tags",
 "remarks","address","state","is_active","ledger_code"
];
function sanitizeCustomerPayload(data={}){return Object.fromEntries(CUSTOMER_FIELDS.filter(key=>Object.prototype.hasOwnProperty.call(data,key)).map(key=>[key,data[key]]));}
export async function createCustomer(data,companyId){
  if(!companyId)throw new Error("Please select a Current Company.");
  const {data:created,error}=await supabase.rpc("create_party_with_ledger",{p_company_id:companyId,p_party_kind:"customer",p_payload:sanitizeCustomerPayload(data)});
  if(error)throw error;
  return created;
}
export async function getCustomers(companyId){if(!companyId)return[];const {data,error}=await supabase.from("customers").select("*").eq("company_id",companyId).order("customer_name");if(error)throw error;return data;}
export async function getCustomerById(customerId,companyId){let q=supabase.from("customers").select("*").eq("id",customerId);if(companyId)q=q.eq("company_id",companyId);const {data,error}=await q.single();if(error)throw error;return data;}
export async function updateCustomer(id,data,companyId){if(!companyId)throw new Error("Please select a Current Company.");const {error}=await supabase.from("customers").update(sanitizeCustomerPayload(data)).eq("id",id).eq("company_id",companyId);if(error)throw error;}
export async function deleteCustomer(id,companyId){if(!companyId)throw new Error("Please select a Current Company.");const {error}=await supabase.from("customers").delete().eq("id",id).eq("company_id",companyId);if(error)throw error;}
