import {supabase} from "../supabase/supabaseClient";
// Only send fields that actually exist in the public.vendors table.
// Customer-only fields (notably customer_code) must never be sent to vendor operations.
const VENDOR_FIELDS = [
  "vendor_name","legal_name","vendor_code","vendor_type","vendor_group","constitution",
  "gst_registration_type","gstin","pan","gst_registered","place_of_supply","composition_scheme",
  "reverse_charge_applicable","tds_applicable","tcs_applicable","e_invoice_applicable",
  "opening_balance","opening_balance_type","credit_limit","credit_period_days","payment_terms",
  "default_purchase_ledger","default_payment_mode","billing_address_line1","billing_address_line2",
  "billing_city","billing_state","billing_pin","billing_country","shipping_same_as_billing",
  "shipping_address_line1","shipping_address_line2","shipping_city","shipping_state","shipping_pin",
  "shipping_country","contact_person","designation","mobile","alternate_mobile","email","website",
  "bank_account_holder","bank_name","bank_account_number","bank_ifsc","bank_branch","bank_account_type",
  "main_group_id","intermediate_group_id","subgroup_id","msme_udyam_number","vendor_category","remarks","address","state","is_active"
];
const EDITABLE_VENDOR_FIELDS = VENDOR_FIELDS.filter(key => !["opening_balance","opening_balance_type"].includes(key));

function sanitizeVendorPayload(data={},fields=VENDOR_FIELDS) {
  return Object.fromEntries(fields.filter(key => Object.prototype.hasOwnProperty.call(data,key)).map(key => [key,key==="gstin"?String(data[key]||"").trim().toUpperCase():data[key]]));
}
function requireCompany(companyId){if(!companyId)throw new Error("Please select a Current Company.");}
export async function createVendor(data,companyId){
  requireCompany(companyId);
  const payload=sanitizeVendorPayload(data);
  const {data:created,error}=await supabase.rpc("create_party_with_ledger",{p_company_id:companyId,p_party_kind:"vendor",p_payload:payload});
  if(error)throw error;
  return created;
}
export async function getVendors(companyId){
  requireCompany(companyId);
  const {data,error}=await supabase.from("vendors").select("*").eq("company_id",companyId).order("vendor_name");
  if(error)throw error;
  return data||[];
}
export async function updateVendor(id,data,companyId){
  if(!id)throw new Error("Vendor is required.");
  requireCompany(companyId);
  const payload=sanitizeVendorPayload(data,EDITABLE_VENDOR_FIELDS);
  const {data:updated,error}=await supabase.rpc("update_party_with_ledger",{p_company_id:companyId,p_party_role:"supplier",p_party_id:id,p_payload:payload});
  if(error)throw error;
  if(!updated)throw new Error("Vendor not found in the selected company. No changes were made.");
  return updated;
}
export async function deactivateVendor(id,companyId){
  if(!id)throw new Error("Vendor is required.");
  requireCompany(companyId);
  const {data:updated,error}=await supabase.from("vendors").update({is_active:false}).eq("id",id).eq("company_id",companyId).select("id").maybeSingle();
  if(error)throw error;
  if(!updated)throw new Error("Vendor not found in the selected company.");
}
export async function getVendorsForDropdown(companyId){
  requireCompany(companyId);
  const {data,error}=await supabase.from("vendors").select("id,vendor_name").eq("company_id",companyId).eq("is_active",true).order("vendor_name");
  if(error)throw error;
  return data||[];
}
