import React,{useEffect,useState} from "react";
import BulkTransactionImport from "../../components/BulkTransactionImport";
import PartyMasterForm from "../../components/PartyMasterForm";
import PartyLedgerReconciliation from "../../components/PartyLedgerReconciliation";
import PartyGSTINDuplicateAudit from "../../components/PartyGSTINDuplicateAudit";
import PartyLedgerCodeSettings from "../../components/PartyLedgerCodeSettings";
import {useCompany} from "../../context/CompanyContext";
import {createCustomer,getCustomers,updateCustomer,deactivateCustomer} from "../../services/customerService";
import "../../css/masters/Customers.css";
function Customers(){const {currentCompanyId}=useCompany();const [customers,setCustomers]=useState([]);const [showForm,setShowForm]=useState(false);const [editing,setEditing]=useState(null);
useEffect(()=>{if(currentCompanyId)loadCustomers();else setCustomers([]);},[currentCompanyId]);
const loadCustomers=async()=>{try{setCustomers(await getCustomers(currentCompanyId)||[]);}catch(e){console.error(e);}};
const save=async data=>{try{if(!currentCompanyId){alert("Please select a Current Company.");return;}if(editing){await updateCustomer(editing.id,data,currentCompanyId);alert("Customer updated successfully.");}else{await createCustomer(data,currentCompanyId);alert("Customer saved successfully.");}setEditing(null);setShowForm(false);loadCustomers();}catch(e){alert(e.message);}};
const edit=c=>{setEditing(c);setShowForm(true);};
const deactivate=async id=>{if(!window.confirm("Deactivate this customer? This preserves transaction history and linked ledgers."))return;try{await deactivateCustomer(id,currentCompanyId);loadCustomers();}catch(e){alert(e.message);}};
return <div className="customers-page"><PartyLedgerCodeSettings/><PartyGSTINDuplicateAudit role="Customer"/><PartyLedgerReconciliation role="Customer"/><h2>Customers Master</h2><BulkTransactionImport kind="customers" onImported={loadCustomers}/>{showForm?<PartyMasterForm key={editing?.id||"new-customer"} kind="customer" initialData={editing} onSave={save} onCancel={()=>{setShowForm(false);setEditing(null);}}/>:<button className="party-add-button" onClick={()=>{setEditing(null);setShowForm(true);}}>+ Add Customer</button>}<div className="party-table-wrap"><table className="customer-grid"><thead><tr><th>Customer</th><th>Ledger No.</th><th>GSTIN</th><th>PAN</th><th>Mobile</th><th>Email</th><th>State</th><th>Status</th><th>Actions</th></tr></thead><tbody>{customers.length?customers.map(c=><tr key={c.id}><td>{c.customer_name}</td><td>{c.ledger_code||'—'}</td><td>{c.gstin}</td><td>{c.pan}</td><td>{c.mobile}</td><td>{c.email}</td><td>{c.billing_state||c.state}</td><td>{c.is_active===false?"Inactive":"Active"}</td><td><button type="button" onClick={()=>edit(c)}>Edit</button><button type="button" disabled={c.is_active===false} onClick={()=>deactivate(c.id)}>Deactivate</button></td></tr>):<tr><td colSpan="9">No customers found</td></tr>}</tbody></table></div></div>}
export default Customers;
