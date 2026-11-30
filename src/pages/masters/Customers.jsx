import React,{useEffect,useState} from "react";
import BulkTransactionImport from "../../components/BulkTransactionImport";
import PartyMasterForm from "../../components/PartyMasterForm";
import {useCompany} from "../../context/CompanyContext";
import {createCustomer,getCustomers,updateCustomer,deleteCustomer} from "../../services/customerService";
import "../../css/masters/Customers.css";

const VIEW_FIELDS=[
 ["customer_name","Customer Name"],["legal_name","Legal / Trade Name"],["ledger_code","Ledger Number"],["customer_code","Customer Code"],["customer_type","Customer Type"],["customer_group","Customer Group"],["gst_registration_type","GST Registration Type"],["gstin","GSTIN"],["pan","PAN"],["gst_registered","GST Registered"],["place_of_supply","Place of Supply"],["opening_balance","Opening Balance"],["opening_balance_type","Balance Type"],["credit_limit","Credit Limit"],["credit_period_days","Credit Period"],["payment_terms","Payment Terms"],["default_sales_ledger","Default Sales Ledger"],["billing_address_line1","Billing Address"],["billing_city","Billing City"],["billing_state","State"],["billing_pin","PIN Code"],["mobile","Mobile"],["email","Email"],["is_active","Status"]
];
function Customers(){
 const {currentCompanyId}=useCompany();
 const [customers,setCustomers]=useState([]);
 const [editing,setEditing]=useState(null);
 const [showForm,setShowForm]=useState(false);
 const [selectedIds,setSelectedIds]=useState([]);
 const [openActionMenuId,setOpenActionMenuId]=useState(null);
 const [viewing,setViewing]=useState(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 useEffect(()=>{if(currentCompanyId)loadCustomers();else{setCustomers([]);setSelectedIds([]);}},[currentCompanyId]);
 const loadCustomers=async()=>{try{setCustomers(await getCustomers(currentCompanyId)||[]);setSelectedIds([]);}catch(e){setMessage(e.message||"Failed to load customers.");}};
 const save=async data=>{try{if(!currentCompanyId){alert("Please select a Current Company.");return;}if(editing){await updateCustomer(editing.id,data,currentCompanyId);alert("Customer updated successfully.");}else{await createCustomer(data,currentCompanyId);alert("Customer saved successfully.");}setEditing(null);setShowForm(false);loadCustomers();}catch(e){alert(e.message);}};
 const edit=c=>{setEditing(c);setShowForm(true);setOpenActionMenuId(null);};
 const remove=async ids=>{if(!currentCompanyId||!ids.length)return;if(!window.confirm(`Delete ${ids.length} selected customer(s)? This may fail if a customer is linked to accounting records.`))return;setBusy(true);let deleted=0,failed=[];for(const id of ids){try{await deleteCustomer(id,currentCompanyId);deleted++;}catch(e){failed.push(e.message||"Delete failed");}}setBusy(false);setOpenActionMenuId(null);setSelectedIds([]);await loadCustomers();setMessage(`${deleted} customer(s) deleted.${failed.length? ` ${failed.length} failed: ${failed[0]}`:""}`);};
 const toggleOne=id=>setSelectedIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
 const allSelected=customers.length>0&&customers.every(c=>selectedIds.includes(c.id));
 const toggleAll=()=>setSelectedIds(allSelected?[]:customers.map(c=>c.id));
 return <div className="customers-page"><h2>Customers Master</h2><BulkTransactionImport kind="customers" onImported={loadCustomers}/>
 {message&&<div className="customer-message" role="status">{message}<button type="button" onClick={()=>setMessage("")}>×</button></div>}
 {showForm?<PartyMasterForm key={editing?.id||"new-customer"} kind="customer" initialData={editing} onSave={save} onCancel={()=>{setShowForm(false);setEditing(null);}}/>:<button className="party-add-button" onClick={()=>{setEditing(null);setShowForm(true);}}>+ Add Customer</button>}
 {selectedIds.length>0&&<div className="customer-bulk-toolbar"><span>{selectedIds.length} selected</span><button type="button" disabled={busy} className="customer-bulk-delete" onClick={()=>remove(selectedIds)}>Delete selected</button><button type="button" onClick={()=>setSelectedIds([])}>Clear selection</button></div>}
 <div className="party-table-wrap"><table className="customer-grid"><thead><tr><th className="customer-check-cell"><input type="checkbox" aria-label="Select all customers" checked={allSelected} onChange={toggleAll}/></th><th>Customer</th><th>Ledger No.</th><th>GSTIN</th><th>PAN</th><th>Mobile</th><th>Email</th><th>State</th><th>Status</th><th>Action</th></tr></thead><tbody>{customers.length?customers.map(c=><tr key={c.id}><td className="customer-check-cell"><input type="checkbox" aria-label={`Select ${c.customer_name}`} checked={selectedIds.includes(c.id)} onChange={()=>toggleOne(c.id)}/></td><td>{c.customer_name}</td><td>{c.ledger_code||"—"}</td><td>{c.gstin||"—"}</td><td>{c.pan||"—"}</td><td>{c.mobile||"—"}</td><td>{c.email||"—"}</td><td>{c.billing_state||c.state||"—"}</td><td>{c.is_active===false?"Inactive":"Active"}</td><td><div className="customer-action-wrap"><button type="button" className="customer-action-trigger" aria-label={`Actions for ${c.customer_name}`} title="Actions" onClick={()=>setOpenActionMenuId(openActionMenuId===c.id?null:c.id)}>⋮</button>{openActionMenuId===c.id&&<div className="customer-action-menu"><button type="button" onClick={()=>{setViewing(c);setOpenActionMenuId(null);}}>View</button><button type="button" onClick={()=>edit(c)}>Edit</button><button type="button" className="danger" onClick={()=>remove([c.id])}>Delete</button></div>}</div></td></tr>):<tr><td colSpan="10">No customers found</td></tr>}</tbody></table></div>
 {viewing&&<div className="customer-modal-backdrop" role="presentation" onClick={e=>{if(e.target===e.currentTarget)setViewing(null);}}><section className="customer-view-modal" role="dialog" aria-modal="true"><header><div><small>Customer details</small><h3>{viewing.customer_name}</h3></div><button type="button" aria-label="Close" onClick={()=>setViewing(null)}>×</button></header><div className="customer-view-grid">{VIEW_FIELDS.map(([key,label])=><div key={key}><span>{label}</span><strong>{key==="is_active"?(viewing[key]===false?"Inactive":"Active"):viewing[key]||"—"}</strong></div>)}</div><footer><button type="button" onClick={()=>{const c=viewing;setViewing(null);edit(c);}}>Edit customer</button><button type="button" className="customer-view-close" onClick={()=>setViewing(null)}>Close</button></footer></section></div>}
 </div>;
}
export default Customers;
