import React,{useEffect,useState} from "react";
import {supabase} from "../supabase/supabaseClient";
import {useCompany} from "../context/CompanyContext";
export default function PartyGSTINDuplicateAudit(){
 const {currentCompanyId}=useCompany();const [rows,setRows]=useState([]);const [busy,setBusy]=useState(false);const [message,setMessage]=useState("");
 const load=async()=>{if(!currentCompanyId){setRows([]);return;}setBusy(true);setMessage("");try{const {data,error}=await supabase.rpc("audit_party_gstin_duplicates",{p_company_id:currentCompanyId});if(error)throw error;setRows(data||[]);}catch(e){setMessage(e.message||"GSTIN audit unavailable. Apply the duplicate-audit migration first.");}finally{setBusy(false);}};
 useEffect(()=>{load();},[currentCompanyId]);
 return <section style={{border:"1px solid #d7dce4",borderRadius:12,padding:14,margin:"14px 0"}}><h3>GSTIN Duplicate Audit</h3><p>Read-only review of duplicate GSTIN registrations within each party role. Existing duplicate records are not automatically deleted or merged.</p>{message&&<p role="status">{message}</p>}{busy&&<p>Checking…</p>}{!busy&&rows.length===0&&<p>No duplicate GSTIN groups found.</p>}{rows.map(row=><article key={row.party_role+row.normalized_gstin} style={{borderTop:"1px solid #e5e7eb",padding:"10px 0"}}><strong>{row.party_role}: {row.normalized_gstin}</strong><p>{row.duplicate_count} records share this GSTIN.</p>{(row.parties||[]).map(p=><div key={p.id} style={{padding:"3px 0"}}>{p.name} · {p.ledger_id?"Linked ledger":"No linked ledger"} · {p.active===false?"Inactive":"Active"}</div>)}</article>)}<button type="button" onClick={load} disabled={busy}>Refresh GSTIN audit</button></section>;
}
