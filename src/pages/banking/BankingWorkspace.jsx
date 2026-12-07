import React, { useEffect, useMemo, useState } from "react";
import BulkTransactionImport from "../../components/BulkTransactionImport";
import { useLocation } from "react-router-dom";
import {
  FiArrowDownLeft, FiArrowUpRight, FiUploadCloud,
  FiPlus, FiRefreshCw, FiSearch, FiDownload, FiCheck, FiX, FiLink,
  FiMoreVertical, FiCalendar, FiChevronDown, FiSliders, FiCheckCircle,
  FiAlertCircle, FiClock, FiCreditCard, FiFileText, FiSettings,
  FiArrowRight, FiZap, FiEye, FiFilter, FiTrash2
} from "react-icons/fi";
import { useCompany } from "../../context/CompanyContext";
import { supabase } from "../../supabase/supabaseClient";
import { loadTransactionIntelligence, classifySYDTransaction, saveSYDClassificationRule } from "../../services/ai/transactionIntelligenceService";
import "../../css/banking/BankingWorkspace.css";
import { postBankStatementLine } from "../../services/sourceVoucherPostingService";

const initialTransactions = [
  { id: 1, date: "11 Jul 2026", narration: "NEFT - ABC Suppliers Pvt Ltd", ref: "NEFT452316", amount: -250000, type: "Purchase / Supplier Payment", ledger: "Purchase - ABC Suppliers", status: "To Post" },
  { id: 2, date: "10 Jul 2026", narration: "RTGS - Customer Payment", ref: "RTGS993210", amount: 380000, type: "Receipt from Customer", ledger: "Debtors - M/s XYZ", status: "Posted" },
  { id: 3, date: "09 Jul 2026", narration: "IMPS - Electricity Bill", ref: "IMPS776221", amount: -42560, type: "Expenses", ledger: "Electricity Expenses", status: "Unclassified" },
  { id: 4, date: "09 Jul 2026", narration: "UPI - Office Expenses", ref: "UPI554990", amount: -6850, type: "Expenses", ledger: "Office Expenses", status: "Unclassified" },
  { id: 5, date: "08 Jul 2026", narration: "Charges - NEFT", ref: "CHG77231", amount: -35.4, type: "Bank Charges", ledger: "Bank Charges", status: "To Post" },
  { id: 6, date: "07 Jul 2026", narration: "Own Account Transfer", ref: "TRF118820", amount: 150000, type: "Contra / Transfer", ledger: "ICICI Current Account", status: "Posted" }
];
const money = value => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(Math.abs(Number(value) || 0));
const balanceMoney = value => (Number(value) < 0 ? "- " : "") + money(value);
const bankAccounts = [
  { name: "HDFC Current Account", bank: "HDFC Bank", number: "•••• 5678", balance: 4876230, date: "11 Jul 2026", color: "hdfc" },
  { name: "SBI Current Account", bank: "State Bank of India", number: "•••• 9012", balance: 1240560.75, date: "10 Jul 2026", color: "sbi" },
  { name: "ICICI Current Account", bank: "ICICI Bank", number: "•••• 4567", balance: 892130, date: "09 Jul 2026", color: "icici" }
];
const categories = ["Unclassified", "Purchase / Supplier Payment", "Receipt from Customer", "Advances Recovered from Directors", "Advances Paid to Directors", "Payment Reversal", "Secured Loans", "Unsecured Loans", "Expenses", "Bank Charges", "Contra / Transfer", "Loan / EMI", "Salary Payment", "Tax Payment", "Capital / Investment", "Other"];

export default function BankingWorkspace() {
  const { currentCompany } = useCompany();
  const location = useLocation();
  const [tab, setTab] = useState(() =>
    new URLSearchParams(location.search).get("tab") === "reconciliation"
      ? "Reconciliation"
      : "Overview"
  );

  const [transactions, setTransactions] = useState([]);
  const [selected, setSelected] = useState([]);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [duplicateReview, setDuplicateReview] = useState(null);
  const [selectedDuplicateIds, setSelectedDuplicateIds] = useState([]);
  const [deletingIds, setDeletingIds] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All Transactions");
  const [account, setAccount] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [importStep, setImportStep] = useState(1);
  const [importMethod, setImportMethod] = useState("aggregator");
  const [selectedBanks, setSelectedBanks] = useState(["HDFC Bank", "SBI"]);
  const [fileName, setFileName] = useState("");
  const [notice, setNotice] = useState("");
  const [reconMatched, setReconMatched] = useState(false);
  const [period, setPeriod] = useState("Apr 2025");
  const [settingsTab, setSettingsTab] = useState("Account Aggregator");
  const [realAccounts, setRealAccounts] = useState([]);
  const [accountLedgers, setAccountLedgers] = useState([]);
  const [accountModal, setAccountModal] = useState(false);
  const [accountForm, setAccountForm] = useState({bank_name:"",account_holder_name:"",account_number:"",ifsc:"",branch_name:"",account_type:"Current"});
  const [accountSaving, setAccountSaving] = useState(false);
  const [manualFile, setManualFile] = useState(null);
  const [manualAccountId, setManualAccountId] = useState("");
  const [parsedLines, setParsedLines] = useState([]);
  const [manualError, setManualError] = useState("");
  const [manualSaving, setManualSaving] = useState(false);
  const [ruleEditor,setRuleEditor]=useState(null);
  const [ruleSaving,setRuleSaving]=useState(false);
  const [autoPostingIds,setAutoPostingIds]=useState([]);
  const [postingIds,setPostingIds]=useState([]);
  const companyId = currentCompany?.id || currentCompany?.company_id;
  // Fetch complete Supabase datasets in pages; default PostgREST row cap is commonly 1,000.
  const fetchAllRows = async (query, pageSize = 1000) => {
    const allRows = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await query.range(from, from + pageSize - 1);
      if (error) throw error;
      const page = data || [];
      allRows.push(...page);
      if (page.length < pageSize) break;
    }
    return allRows;
  };
  const loadBankingData = async () => {
    if (!companyId) return;
    let accounts, lines, accountError, linesError;
    try {
      [accounts, lines] = await Promise.all([
        fetchAllRows(supabase.from("bank_account_profiles").select("*").eq("company_id",companyId).eq("is_active",true).order("created_at",{ascending:true})),
        fetchAllRows(supabase.from("bank_statement_lines").select("*").eq("company_id",companyId).order("statement_date",{ascending:false}).order("id",{ascending:true}))
      ]);
    } catch (error) {
      setNotice("Banking data could not be fully loaded: "+error.message);
      return;
    }
    if(accountError) setNotice("Bank accounts could not be loaded: "+accountError.message); else setRealAccounts(accounts||[]);
    if(linesError) setNotice("Transactions could not be loaded: "+linesError.message);
    else { let intelligenceContext=null; try { intelligenceContext=await loadTransactionIntelligence(companyId); } catch(intelligenceError) { console.warn("SYD transaction intelligence unavailable:",intelligenceError.message); } setTransactions((lines||[]).map(line=>{ const tx={id:line.id,accountId:line.bank_account_id,date:line.statement_date,narration:line.narration||"",description:line.narration||"",reference:line.reference_number||"",ref:line.reference_number||"",amount:(line.direction==="Debit"?-1:1)*Number(line.amount||0),direction:line.direction==="Debit"?"debit":"credit",partyName:line.party_name||"",gstin:line.gstin||"",type:line.category||"Unclassified",ledger:line.ledger_name||"",ledgerId:line.ledger_id||"",status:line.classification_status||"Unclassified",raw:line}; const intelligence=intelligenceContext?classifySYDTransaction(tx,intelligenceContext):null; const alreadyPosted=["Posted","Journal Posted"].includes(line.classification_status); return {...tx,intelligence,...(!alreadyPosted&&intelligence?.autoApply&&intelligence.ledger?{ledgerId:intelligence.ledger.id,ledger:intelligence.ledger.ledger_name,type:intelligence.type,status:"To Post"}:{})}; })); }
  };
  useEffect(()=>{loadBankingData();},[companyId]);
  useEffect(()=>{if(!companyId)return;const pending=transactions.filter(row=>row.intelligence?.autoPost&&row.status==="To Post"&&row.ledgerId&&!autoPostingIds.includes(row.id));if(!pending.length)return;setAutoPostingIds(ids=>[...ids,...pending.map(row=>row.id)]);(async()=>{for(const row of pending){try{const result=await postBankStatementLine(companyId,{id:row.id,bank_account_id:row.accountId||row.raw.bank_account_id,statement_date:row.date||row.raw.statement_date,reference_number:row.reference||row.raw.reference_number,narration:row.narration||row.description,amount:row.raw.amount,direction:row.raw.direction,category:row.type,ledger_id:row.ledgerId,matched_voucher_id:row.raw.matched_voucher_id});const status=result?.status||"Posted";setTransactions(list=>list.map(item=>item.id===row.id?{...item,status,raw:{...item.raw,matched_voucher_id:result?.voucherId||item.raw.matched_voucher_id}}:item));}catch(error){setTransactions(list=>list.map(item=>item.id===row.id?{...item,status:"Needs Review"}:item));setNotice("Auto-Post stopped for "+(row.narration||row.id)+": "+error.message);}}})();},[companyId,transactions,autoPostingIds]);
  useEffect(()=>{if(!companyId)return;supabase.from("chart_of_accounts").select("id,ledger_name,ledger_code,opening_balance,opening_balance_type").eq("company_id",companyId).eq("is_active",true).order("ledger_name").then(({data,error})=>{if(error)setNotice(error.message);else setAccountLedgers(data||[]);});},[companyId]);
  const saveBankAccount = async (e) => { e.preventDefault(); if(!companyId || !accountForm.bank_name.trim()) return; setAccountSaving(true); try {
    const {data:gr,error:ge}=await supabase.from("account_groups").select("id").eq("company_id",companyId).eq("group_name","Bank Accounts").limit(1); if(ge)throw ge; let groupId=gr?.[0]?.id;
    if(!groupId){const {data:ng,error:ne}=await supabase.from("account_groups").insert({company_id:companyId,group_name:"Bank Accounts",group_code:"BANK_ACCOUNTS",account_nature:"Asset",normal_balance:"Debit",statement_classification:"Balance Sheet"}).select("id").single();if(ne)throw ne;groupId=ng.id;}
    const ledgerName=accountForm.bank_name.trim()+" - "+(accountForm.account_number.slice(-4)||"Account");
    const {data:led,error:le}=await supabase.from("chart_of_accounts").insert({company_id:companyId,ledger_name:ledgerName,ledger_code:"BANK"+Date.now().toString().slice(-7),group_id:groupId,opening_balance:0,opening_balance_type:"Debit",gst_applicable:false,is_system:false,is_active:true}).select("id").single();if(le)throw le;
    const {error:pe}=await supabase.from("bank_account_profiles").insert({company_id:companyId,ledger_id:led.id,bank_name:accountForm.bank_name.trim(),account_holder_name:accountForm.account_holder_name||null,account_number_masked:accountForm.account_number?"****"+accountForm.account_number.slice(-4):null,ifsc:accountForm.ifsc.toUpperCase()||null,branch_name:accountForm.branch_name||null,account_type:accountForm.account_type,is_active:true});if(pe)throw pe;
    setNotice("Bank account saved successfully.");setAccountModal(false);setAccountForm({bank_name:"",account_holder_name:"",account_number:"",ifsc:"",branch_name:"",account_type:"Current"});const {data:reload,error:re}=await supabase.from("bank_account_profiles").select("*").eq("company_id",companyId).eq("is_active",true);if(re)throw re;setRealAccounts(reload||[]);
  }catch(err){setNotice("Could not save bank account: "+err.message);}finally{setAccountSaving(false);}};
  const downloadBankStatementTemplate = () => {
    const headers = ["Transaction Date (YYYY-MM-DD)", "Description / Narration", "Reference Number", "Debit", "Credit", "Amount"];
    const csv = headers.join(",") + "\r\n";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "SYD_Bank_Statement_Import_Template.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const parseManualCsv = async (file) => {
    setManualError(""); setParsedLines([]); if (!file) return;
    try {
      const raw = await file.text();
      const rows = raw.split(/\r?\n/).filter(line => line.trim());
      const csvLine = (s) => { const a=[]; let v="",q=false; for(let i=0;i<s.length;i++){const ch=s[i];if(ch==='"'&&s[i+1]==='"'&&q){v+='"';i++;}else if(ch==='"')q=!q;else if(ch===','&&!q){a.push(v.trim());v="";}else v+=ch;}a.push(v.trim());return a; };
      const norm = s => String(s||"").toLowerCase().replace(/[\s._()/-]+/g,"");
      let headerIndex=-1,hdr=[];
      for(let i=0;i<Math.min(rows.length,30);i++){const candidate=csvLine(rows[i]).map(norm);const hasDate=candidate.some(h=>h.includes("date"));const hasNarration=candidate.some(h=>["narration","description","particulars","details","transactionremarks"].some(t=>h.includes(t)));const hasMoney=candidate.some(h=>h.includes("amount")||h.includes("debit")||h.includes("credit"));if(hasDate&&hasNarration&&hasMoney){headerIndex=i;hdr=candidate;break;}}
      if(headerIndex<0){setManualError("Could not locate transaction header. Expected Date, Narration/Description and Amount or Debit/Credit columns.");return;}
      const ix=terms=>hdr.findIndex(h=>terms.some(t=>h.includes(t)));
      const dateI=ix(["transactiondate","valuedate","date"]),descI=ix(["narration","description","particulars","details","transactionremarks"]),refI=ix(["referencenumber","reference","refno","chequeno","cheque"]),debitI=ix(["debitamount","debit","withdrawal"]),creditI=ix(["creditamount","credit","deposit"]),amountI=ix(["amount"]);
      const toDate=s=>{const v=String(s||"").trim();if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;const p=v.split(/[\/-]/);if(p.length!==3)return "";let [day,month,year]=p;if(year.length===2)year="20"+year;return year+"-"+month.padStart(2,"0")+"-"+day.padStart(2,"0");};
      const money=s=>{const v=String(s||"").replace(/[\s,₹]/g,"").replace(/[()]/g,"");if(!v)return 0;const n=Number(v);return Number.isFinite(n)?n:NaN;};
      const data=rows.slice(headerIndex+1).map(line=>{const v=csvLine(line),date=toDate(v[dateI]),narration=String(v[descI]||"").trim();const debit=debitI>=0?money(v[debitI]):0,credit=creditI>=0?money(v[creditI]):0,amt=amountI>=0?money(v[amountI]):0;const signed=(debitI>=0||creditI>=0)?credit-debit:amt;return {statement_date:date,narration,reference_number:refI>=0?(v[refI]||null):null,amount:Math.abs(signed),direction:signed>=0?"Credit":"Debit",match_status:"Unmatched",import_batch:file.name,source_provider:"manual_csv"};}).filter(x=>x.statement_date&&x.narration&&Number.isFinite(x.amount)&&x.amount>0);
      if(!data.length){setManualError("Transaction header found, but no valid transaction rows were parsed. Check the date and debit/credit columns.");return;}
      setParsedLines(data);
    } catch(err) { setManualError("CSV reading failed: "+(err?.message||"Unknown error")); }
  };
  const importManualCsv = async () => {if(!companyId||!manualAccountId||!parsedLines.length)return;setManualSaving(true);try{const {error}=await supabase.from("bank_statement_lines").insert(parsedLines.map(r=>({...r,company_id:companyId,bank_account_id:manualAccountId})));if(error)throw error;setNotice(parsedLines.length+" statement transactions imported.");await loadBankingData();setShowImport(false);setImportStep(1);setParsedLines([]);setManualFile(null);}catch(e){setManualError("Import failed: "+e.message);}finally { setManualSaving(false); }
  };

  // Sidebar submenu links use query parameters to open the matching Banking workspace.
  useEffect(() => {
    const requestedTab = new URLSearchParams(location.search).get("tab");
    const tabMap = {
      overview: "Overview",
      transactions: "Transactions",
      reconciliation: "Reconciliation",
      accounts: "Bank Accounts",
      settings: "Settings",
    };

    if (requestedTab === "import") {
      setTab("Overview");
      setShowImport(true);
      setImportStep(1);
      return;
    }

    setShowImport(false);
    setTab(tabMap[requestedTab] || "Overview");
  }, [location.search]);

  const bankBalanceSummary = useMemo(() => {
    const accountIds = new Set(realAccounts.map(item => item.id));
    const openingBalance = realAccounts.reduce((total, bank) => {
      const ledger = accountLedgers.find(item => item.id === bank.ledger_id);
      const value = Number(ledger?.opening_balance || 0);
      const signedOpening = String(ledger?.opening_balance_type || "Debit").toLowerCase() === "credit" ? -value : value;
      return total + signedOpening;
    }, 0);
    const bankLines = transactions.filter(row => accountIds.has(row.accountId));
    const totalCredits = bankLines.reduce((total, row) => total + (String(row.raw?.direction || row.direction).toLowerCase() === "credit" ? Math.abs(Number(row.raw?.amount ?? row.amount) || 0) : 0), 0);
    const totalDebits = bankLines.reduce((total, row) => total + (String(row.raw?.direction || row.direction).toLowerCase() === "debit" ? Math.abs(Number(row.raw?.amount ?? row.amount) || 0) : 0), 0);
    return { openingBalance, totalCredits, totalDebits, closingBalance: openingBalance + totalCredits - totalDebits };
  }, [realAccounts, accountLedgers, transactions]);
  const visibleTransactions = useMemo(() => transactions.filter(row => {
    const matchesSearch = !search || [row.narration, row.ref, row.ledger].join(" ").toLowerCase().includes(search.toLowerCase());
    const matchesFilter = filter === "All Transactions" || row.status === filter;
    return matchesSearch && matchesFilter;
  }), [transactions, search, filter]);

  const selectedPostableCount = transactions.filter(row => selected.includes(row.id) && !["Posted","Journal Posted","Check Duplicate","Needs Review"].includes(row.status) && !row.raw?.matched_voucher_id).length;

  const updateTransaction = async (id,key,value) => {
    const row=transactions.find(item=>item.id===id);
    if(!row)return;
    if(key==="type"){
      const directorPurpose=value==="Advances Recovered from Directors"||value==="Advances Paid to Directors";
      const isPaymentReversal=value==="Payment Reversal";
      const isLoanReceipt=value==="Secured Loans"||value==="Unsecured Loans";
      const expectedDirection=value==="Advances Recovered from Directors"?"credit":value==="Advances Paid to Directors"?"debit":(isPaymentReversal||isLoanReceipt)?"credit":null;
      const actualDirection=String(row.raw?.direction||row.direction||"").toLowerCase();
      if((directorPurpose||isPaymentReversal||isLoanReceipt)&&actualDirection!==expectedDirection){
        setNotice(value+" requires a bank "+(expectedDirection==="credit"?"credit (receipt)":"debit (payment)")+". This transaction has a bank "+actualDirection+".");
        return;
      }
      if(isLoanReceipt&&!row.ledgerId){
        setNotice("For "+value+", select the corresponding loan liability ledger (secured loan or unsecured loan) as the accounting mapping.");
        return;
      }
      if(isPaymentReversal&&!row.ledgerId){
        setNotice("For Payment Reversal, select the same expense, supplier, or payable ledger that was credited by the original payment. The reversal must reverse the original counterpart.");
        return;
      }
      const directorLedger=directorPurpose?accountLedgers.find(item=>String(item.ledger_code||"")==="1102"||String(item.ledger_name||"").trim().toLowerCase()==="advance to directors"):null;
      if(directorPurpose&&!directorLedger){
        setNotice("Advance to Directors ledger (code 1102) is missing or inactive. Refresh Chart of Accounts before classifying.");
        return;
      }
      const patch={category:value,classification_status:value==="Unclassified"?"Unclassified":"To Post"};
      if(directorPurpose){patch.ledger_id=directorLedger.id;patch.ledger_name=directorLedger.ledger_name;}
      const {error}=await supabase.from("bank_statement_lines").update(patch).eq("id",id).eq("company_id",companyId);
      if(error){setNotice("Category save failed: "+error.message);return;}
      setTransactions(rows=>rows.map(item=>item.id===id?{...item,type:value,...(directorPurpose?{ledgerId:directorLedger.id,ledger:directorLedger.ledger_name}:{}),status:patch.classification_status,raw:{...item.raw,...patch}}:item));
      return;
    }
    if(key==="ledgerId"){
      const ledger=accountLedgers.find(x=>x.id===value);
      const {error}=await supabase.from("bank_statement_lines").update({ledger_id:value||null,ledger_name:ledger?.ledger_name||null,classification_status:value?"To Post":"Unclassified"}).eq("id",id).eq("company_id",companyId);
      if(error){setNotice("Ledger mapping save failed: "+error.message);return;}
      setTransactions(rows=>rows.map(item=>item.id===id?{...item,ledgerId:value,ledger:ledger?.ledger_name||"",status:value?"To Post":"Unclassified",raw:{...item.raw,ledger_id:value||null,ledger_name:ledger?.ledger_name||null}}:item));
    }
  };
  const postSelected = async () => {
    if (!companyId || !selected.length) return;
    setNotice("Posting selected bank transactions...");
    const selectedRows = transactions.filter(row => selected.includes(row.id) && !["Posted","Journal Posted","Check Duplicate","Needs Review"].includes(row.status) && !row.raw?.matched_voucher_id);
    let posted = 0, journalPosted = 0, checkDuplicates = 0, failures = [];
    for (const row of selectedRows) {
      try {
        const result = await postBankStatementLine(companyId, { id: row.id, bank_account_id: row.accountId || row.raw.bank_account_id, statement_date: row.date || row.raw.statement_date, reference_number: row.reference || row.raw.reference_number, narration: row.narration || row.description, amount: row.raw.amount, direction: row.raw.direction, category: row.type, ledger_id: row.ledgerId || row.raw.ledger_id, matched_voucher_id: row.raw.matched_voucher_id });
        if (result?.status === "Journal Posted") journalPosted++;
        else if (result?.status === "Check Duplicate") checkDuplicates++;
        else posted++;
      } catch (error) { failures.push((row.narration || row.description || row.id) + ": " + error.message); }
    }
    await loadBankingData();
    setSelected([]);
    setNotice(posted + " new voucher(s) posted; " + journalPosted + " linked to existing journal voucher(s); " + checkDuplicates + " flagged for duplicate review." + (failures.length ? " Failed: " + failures.slice(0,3).join(" | ") : ""));
  };
  const requestDeleteTransactions = (ids, mode = "manual") => {
    const uniqueIds = [...new Set(ids || [])];
    if (!uniqueIds.length) return;
    setDeleteConfirm({ ids: uniqueIds, mode });
  };
  const findAndSelectDuplicateTransactions = () => {
    const candidates = account
      ? transactions.filter(row => row.accountId === account)
      : transactions;
    const groups = new Map();
    const normalizeDescription = value => String(value || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .replace(/\s+/g, " ");
    for (const row of candidates) {
      const raw = row.raw || {};
      const date = String(raw.statement_date || row.date || "").slice(0, 10);
      const description = normalizeDescription(raw.narration || row.narration || row.description);
      const amountValue = Number(raw.amount ?? Math.abs(Number(row.amount) || 0));
      const amountPaise = Math.round(Math.abs(amountValue) * 100);
      const direction = String(raw.direction || (Number(row.amount) < 0 ? "Debit" : "Credit")).toLowerCase();
      if (!date || !description || !Number.isFinite(amountValue)) continue;
      const key = JSON.stringify([row.accountId || raw.bank_account_id || "", date, description, direction, amountPaise]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    const duplicateIds = [];
    let duplicateGroups = 0;
    let protectedDuplicates = 0;
    const isProtected = row => Boolean(row.raw?.matched_voucher_id) || ["Posted", "Journal Posted"].includes(row.status);
    const compareAge = (a, b) => {
      const aCreated = a.raw?.created_at ? new Date(a.raw.created_at).getTime() : NaN;
      const bCreated = b.raw?.created_at ? new Date(b.raw.created_at).getTime() : NaN;
      if (Number.isFinite(aCreated) && Number.isFinite(bCreated) && aCreated !== bCreated) return aCreated - bCreated;
      const aId = Number(a.id), bId = Number(b.id);
      if (Number.isFinite(aId) && Number.isFinite(bId) && aId !== bId) return aId - bId;
      return String(a.id).localeCompare(String(b.id));
    };
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      duplicateGroups++;
      const ordered = [...group].sort((a, b) => Number(isProtected(b)) - Number(isProtected(a)) || compareAge(a, b));
      for (const duplicate of ordered.slice(1)) {
        if (isProtected(duplicate)) protectedDuplicates++;
        else duplicateIds.push(duplicate.id);
      }
    }
    setSelected(duplicateIds);
    if (!duplicateIds.length) {
      setNotice(protectedDuplicates
        ? "Duplicate groups found, but their extra transactions are already posted or linked to accounting vouchers. They were not selected for deletion."
        : "No duplicate bank statement transactions found using the same bank account, date, normalized description, direction and amount.");
      return;
    }
    setNotice("Found " + duplicateGroups + " duplicate group(s). " + duplicateIds.length + " unposted duplicate transaction(s) have been selected for review. " + (protectedDuplicates ? protectedDuplicates + " posted/linked duplicate(s) were protected. Review the selected rows, then choose Delete Selected." : "Review the selected rows, then choose Delete Selected."));
  };
  const openRemoveDuplicateWorkflow = () => {
    try {
      const candidates = account ? transactions.filter(row => row.accountId === account) : transactions;
      const groups = new Map();
      const normalizeDescription = value => String(value || "")
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .replace(/\s+/g, " ");
      for (const row of candidates) {
        const raw = row.raw || {};
        const date = String(raw.statement_date || row.date || "").slice(0, 10);
        const description = normalizeDescription(raw.narration || row.narration || row.description);
        const amountText = raw.amount ?? Math.abs(Number(row.amount) || 0);
        const amountValue = typeof amountText === "number" ? amountText : Number(String(amountText).replace(/,/g, ""));
        const amountPaise = Math.round(Math.abs(amountValue) * 100);
        const direction = String(raw.direction || row.direction || (Number(row.amount) < 0 ? "Debit" : "Credit")).toLowerCase();
        if (!date || !description || !Number.isFinite(amountValue)) continue;
        const key = JSON.stringify([row.accountId || raw.bank_account_id || "", date, description, direction, amountPaise]);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      const isProtected = row => Boolean(row.raw?.matched_voucher_id) || ["Posted", "Journal Posted"].includes(row.status);
      const compareAge = (a, b) => {
        const aCreated = a.raw?.created_at ? new Date(a.raw.created_at).getTime() : NaN;
        const bCreated = b.raw?.created_at ? new Date(b.raw.created_at).getTime() : NaN;
        if (Number.isFinite(aCreated) && Number.isFinite(bCreated) && aCreated !== bCreated) return aCreated - bCreated;
        const aId = Number(a.id), bId = Number(b.id);
        if (Number.isFinite(aId) && Number.isFinite(bId) && aId !== bId) return aId - bId;
        return String(a.id).localeCompare(String(b.id));
      };
      const reviewGroups = [];
      let duplicateGroups = 0;
      let protectedOnlyGroups = 0;
      for (const [key, group] of groups.entries()) {
        if (group.length < 2) continue;
        duplicateGroups++;
        const protectedRows = group.filter(isProtected).sort(compareAge);
        const unpostedRows = group.filter(row => !isProtected(row)).sort(compareAge);
        if (!unpostedRows.length) {
          protectedOnlyGroups++;
          continue;
        }
        const keepRows = protectedRows.length ? protectedRows : unpostedRows.slice(0, 1);
        const removableRows = protectedRows.length ? unpostedRows : unpostedRows.slice(1);
        if (!removableRows.length) continue;
        const first = group[0];
        reviewGroups.push({
          key,
          date: first.date || first.raw?.statement_date || "",
          narration: first.narration || first.description || first.raw?.narration || "Bank transaction",
          amount: first.raw?.amount ?? Math.abs(Number(first.amount) || 0),
          direction: first.raw?.direction || first.direction || (Number(first.amount) < 0 ? "Debit" : "Credit"),
          accountName: realAccounts.find(item => item.id === first.accountId)?.bank_name || realAccounts.find(item => item.id === first.accountId)?.account_name || "Bank account",
          keepRows,
          removableRows
        });
      }
      const removableIds = reviewGroups.flatMap(group => group.removableRows.map(row => row.id));
      setSelectedDuplicateIds(removableIds);
      setDuplicateReview({ groups: reviewGroups, protectedOnlyGroups, duplicateGroups, scannedCount: candidates.length });
    } catch (error) {
      console.error("SYD remove-duplicates scan failed:", error);
      setNotice("Could not scan duplicate transactions: " + (error?.message || "Unexpected error"));
    }
  };
  const toggleDuplicateRemoval = id => {
    setSelectedDuplicateIds(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]);
  };
  const confirmDuplicateRemovalSelection = () => {
    const allowedIds = new Set((duplicateReview?.groups || []).flatMap(group => group.removableRows.map(row => row.id)));
    const ids = selectedDuplicateIds.filter(id => allowedIds.has(id));
    if (!ids.length) {
      setNotice("Select at least one unposted duplicate transaction to remove.");
      return;
    }
    setDuplicateReview(null);
    requestDeleteTransactions(ids, "duplicate");
  };
  const deleteSelectedTransactions = async () => {
    const ids = deleteConfirm?.ids || [];
    if (!companyId || !ids.length || deletingIds.length) return;
    setDeletingIds(ids);
    try {
      const { data: currentRows, error: checkError } = await supabase.from("bank_statement_lines")
        .select("id,matched_voucher_id,classification_status")
        .eq("company_id", companyId).in("id", ids);
      if (checkError) throw checkError;
      if ((currentRows || []).length !== ids.length) throw new Error("Some selected transactions could not be verified. Refresh the list and try again.");
      const protectedRows = (currentRows || []).filter(row => row.matched_voucher_id || ["Posted", "Journal Posted"].includes(row.classification_status));
      if (protectedRows.length) throw new Error("One or more selected transactions are already linked to accounting vouchers. Remove those selections; linked transactions cannot be deleted here.");
      const { data: deletedRows, error: deleteError } = await supabase.from("bank_statement_lines").delete()
        .eq("company_id", companyId).in("id", ids).is("matched_voucher_id", null)
        .not("classification_status", "in", '("Posted","Journal Posted")').select("id");
      if (deleteError) throw deleteError;
      if ((deletedRows || []).length !== ids.length) throw new Error("Only " + (deletedRows || []).length + " of " + ids.length + " transactions were deleted. Refresh the list to verify the remaining records.");
      setSelected(rows => rows.filter(id => !ids.includes(id)));
      setDeleteConfirm(null);
      await loadBankingData();
      setNotice(ids.length + " bank statement transaction(s) deleted. Accounting vouchers were not deleted.");
    } catch (error) {
      setNotice("Could not delete bank statement transaction(s): " + error.message);
    } finally {
      setDeletingIds([]);
    }
  };
  const rememberTransactionRule = row => { if(!row.ledgerId||!row.narration?.trim()) {setNotice("Select an accounting ledger before saving a rule.");return;} setRuleEditor({row,ruleId:null,matchType:"contains",matchValue:row.partyName||row.narration,mode:"recognize"}); };
  const editTransactionRule = row => {if(!row.intelligence?.ruleId){setNotice("Saved rule details could not be found. Refresh the transactions and try again.");return;}setRuleEditor({row,ruleId:row.intelligence.ruleId,matchType:row.intelligence.ruleMatchType||"contains",matchValue:row.intelligence.ruleMatchValue||"",mode:row.intelligence.autoPost?"auto_post":"recognize"});};
  const removeTransactionRule = async row => {const ruleId=row.intelligence?.ruleId;if(!ruleId)return;try{const {error}=await supabase.from("syd_transaction_rules").update({is_active:false,updated_at:new Date().toISOString()}).eq("id",ruleId).eq("company_id",companyId);if(error)throw error;await loadBankingData();setNotice("Classification rule removed. You can now create and save a new rule.");}catch(error){setNotice("Could not remove rule: "+error.message);}};
  const saveTransactionRule = async e => {e.preventDefault();if(!companyId||!ruleEditor?.row?.ledgerId)return;setRuleSaving(true);try{const {data:userData,error:userError}=await supabase.auth.getUser();if(userError)throw userError;const {row,matchValue}=ruleEditor;const mode=e.nativeEvent?.submitter?.value||ruleEditor.mode;const clean=matchValue.trim();if(clean.length<3)throw new Error("Use at least 3 characters for a reliable matching rule.");const ledger=accountLedgers.find(x=>x.id===row.ledgerId);const payload={rule_name:"Contains: "+clean,match_type:ruleEditor.matchType==="exact"?"exact_narration":"contains_narration",match_value:clean,transaction_direction:row.direction||"any",transaction_type:row.type,ledger_id:row.ledgerId,priority:200,confirmed_by_user:true,auto_apply:true,auto_post:mode==="auto_post",is_active:true,updated_at:new Date().toISOString()};let rule;if(ruleEditor.ruleId){const {data,error}=await supabase.from("syd_transaction_rules").update(payload).eq("id",ruleEditor.ruleId).eq("company_id",companyId).select().single();if(error)throw error;rule=data;}else{rule=await saveSYDClassificationRule(companyId,payload,userData.user?.id);}
    const normalizeRuleText=value=>String(value||"").toLowerCase().normalize("NFKD").replace(/[\\u0300-\\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
    const normalizedKeyword=normalizeRuleText(clean);
    const matches=transactions.filter(tx=>{
      const narration=normalizeRuleText(tx.narration||tx.description||"");
      const searchable=[tx.narration,tx.description,tx.partyName,tx.ref,tx.reference].filter(Boolean).map(normalizeRuleText);
      const textMatches=ruleEditor.matchType==="exact"?narration===normalizedKeyword:searchable.some(value=>value.includes(normalizedKeyword));
      const directionMatches=!row.direction||row.direction==="any"||tx.direction===row.direction;
      const eligibleStatus=!["Posted","Journal Posted","Check Duplicate","Needs Review"].includes(tx.status);
      const eligibleType=tx.status==="Unclassified"||tx.type===row.type;
      return textMatches&&directionMatches&&eligibleStatus&&eligibleType;
    });
    for(const tx of matches){const {error}=await supabase.from("bank_statement_lines").update({category:row.type,ledger_id:row.ledgerId,ledger_name:ledger?.ledger_name||row.ledger,classification_status:"To Post"}).eq("id",tx.id).eq("company_id",companyId);if(error)throw error;}
    const matchedIds=new Set(matches.map(tx=>tx.id));
    setTransactions(list=>list.map(tx=>matchedIds.has(tx.id)?{...tx,type:row.type,ledger:ledger?.ledger_name||row.ledger,ledgerId:row.ledgerId,status:"To Post",intelligence:{ledger,confidence:0.99,source:"Saved company rule: "+rule.rule_name,autoApply:true,autoPost:mode==="auto_post",ruleId:rule.id,ruleName:rule.rule_name,ruleMatchValue:clean,ruleMatchType:ruleEditor.matchType,explanation:"Matched saved company rule"}}:tx));
    setRuleEditor(null);setNotice((ruleEditor.ruleId?"Rule updated. ":"Rule saved. ")+matches.length+" existing matching transaction(s) classified. "+(mode==="auto_post"?"Auto-Post is enabled for eligible matches.":"Transactions are ready for manual posting."));
  }catch(err){setNotice("Could not save/apply rule: "+err.message);}finally{setRuleSaving(false);}};
  const postOneTransaction = async row => {
    if(!companyId||!row.ledgerId||row.status!=="To Post"||postingIds.includes(row.id))return;
    setPostingIds(ids=>[...ids,row.id]);
    try {
      const result=await postBankStatementLine(companyId,{id:row.id,bank_account_id:row.accountId||row.raw.bank_account_id,statement_date:row.date||row.raw.statement_date,reference_number:row.reference||row.raw.reference_number,narration:row.narration||row.description,amount:row.raw.amount,direction:row.raw.direction,category:row.type,ledger_id:row.ledgerId||row.raw.ledger_id,matched_voucher_id:row.raw.matched_voucher_id});
      if(result?.status==="Check Duplicate"){setNotice("Posting stopped: multiple possible existing vouchers were found. Review this transaction in Check Duplicate.");await loadBankingData();return;}
      if(result?.status==="Needs Review"){setNotice("Posting stopped: transaction requires review before it can be posted.");await loadBankingData();return;}
      const voucherId=result?.voucherId||result;
      setTransactions(current=>current.map(item=>item.id===row.id?{...item,status:result?.status==="Journal Posted"?"Journal Posted":"Posted",raw:{...item.raw,classification_status:result?.status==="Journal Posted"?"Journal Posted":"Posted",matched_voucher_id:voucherId}}:item));
      const {data:voucher,error:voucherError}=await supabase.from("accounting_vouchers").select("id,voucher_number,voucher_type,voucher_date,status,total_debit,total_credit").eq("company_id",companyId).eq("id",voucherId).single();
      if(voucherError)throw voucherError;
      const {data:lines,error:lineError}=await supabase.from("accounting_voucher_lines").select("ledger_id,debit,credit,line_narration").eq("company_id",companyId).eq("voucher_id",voucherId).order("line_number");
      if(lineError)throw lineError;
      const ledgerIds=[...new Set((lines||[]).map(x=>x.ledger_id).filter(Boolean))];
      const {data:ledgers,error:ledgerError}=await supabase.from("chart_of_accounts").select("id,ledger_name,ledger_code").eq("company_id",companyId).in("id",ledgerIds);
      if(ledgerError)throw ledgerError;
      const ledgerMap=new Map((ledgers||[]).map(x=>[x.id,x.ledger_name]));
      const lineSummary=(lines||[]).map(x=>(x.debit>0?"Dr ":"Cr ")+(ledgerMap.get(x.ledger_id)||"Unknown ledger")+" ₹"+Number(x.debit>0?x.debit:x.credit).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})).join(" | ");
      await loadBankingData();
      setNotice((result?.status==="Journal Posted"?"Matched existing voucher ":"Posted successfully: ")+voucher.voucher_number+" ("+voucher.voucher_type+") | "+voucher.voucher_date+" | Dr ₹"+Number(voucher.total_debit).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})+" / Cr ₹"+Number(voucher.total_credit).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})+" | "+lineSummary);
    } catch(err) {
      setNotice("Posting failed: "+(err?.message||"Unknown posting error"));
    } finally {
      setPostingIds(ids=>ids.filter(id=>id!==row.id));
    }
  };
  const toggleSelected = id => setSelected(rows => rows.includes(id) ? rows.filter(x => x !== id) : [...rows, id]);
  const toggleSelectedMany = ids => setSelected(rows => ids.every(id => rows.includes(id)) ? rows.filter(id => !ids.includes(id)) : [...new Set([...rows, ...ids])]);

  return <main className="banking-page">
    <div className="banking-breadcrumb">Accounting <span>/</span> Banking <span>/</span> {tab}</div>
    <header className="banking-heading">
      <div><div className="banking-eyebrow">CASH & BANK MANAGEMENT</div><h1>Banking</h1><p>Connect accounts, classify transactions and reconcile your books.</p></div>
      <div className="banking-heading-actions">
        <button className="bank-btn bank-btn-light" onClick={() => {setTab("Bank Accounts");setAccountModal(true);}}><FiPlus/> Add Bank Account</button>
        <button className="bank-btn bank-btn-primary" onClick={() => { setShowImport(true); setImportStep(1); }}><FiUploadCloud/> Import Statement</button>
      </div>
    </header>

    <nav className="banking-tabs">
      {["Overview", "Transactions", "Reconciliation", "Bank Accounts", "Settings"].map(item => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}
    </nav>
    {ruleEditor && <div className="bank-modal-backdrop"><section className="bank-import-modal" role="dialog" aria-modal="true" aria-labelledby="bank-rule-modal-title"><div className="bank-modal-heading"><div><h2 id="bank-rule-modal-title">{ruleEditor.ruleId?"Edit Classification Rule":"Save Classification Rule"}</h2><p>Define the transaction pattern and how matching transactions should be posted.</p></div><button type="button" className="bank-icon-button" onClick={()=>setRuleEditor(null)}><FiX/></button></div><form className="bank-account-form" onSubmit={saveTransactionRule}><label>Match condition<select value={ruleEditor.matchType} onChange={e=>setRuleEditor({...ruleEditor,matchType:e.target.value})}><option value="contains">Contains keyword</option><option value="exact">Exact narration</option></select></label><label>Keyword / narration<input required minLength="3" value={ruleEditor.matchValue} onChange={e=>setRuleEditor({...ruleEditor,matchValue:e.target.value})} placeholder="e.g. ENMAX"/></label><label>Transaction type<select value={ruleEditor.row.type} onChange={e=>setRuleEditor({...ruleEditor,row:{...ruleEditor.row,type:e.target.value}})}>{categories.filter(x=>x!=="Unclassified").map(x=><option key={x} value={x}>{x}</option>)}</select></label><label>Accounting ledger<select required value={ruleEditor.row.ledgerId} onChange={e=>setRuleEditor({...ruleEditor,row:{...ruleEditor.row,ledgerId:e.target.value}})}><option value="">Select ledger...</option>{accountLedgers.map(l=><option key={l.id} value={l.id}>{l.ledger_name}{l.ledger_code?" ("+l.ledger_code+")":""}</option>)}</select></label><label>Posting behaviour<select value={ruleEditor.mode} onChange={e=>setRuleEditor({...ruleEditor,mode:e.target.value})}><option value="recognize">Post Manually</option><option value="auto_post">Post Automatically</option></select></label><div className="bank-modal-actions"><button type="button" className="bank-btn bank-btn-light" onClick={()=>setRuleEditor(null)}>Cancel</button>{ruleEditor.ruleId?<button type="submit" name="postingMode" value={ruleEditor.mode} className="bank-btn bank-btn-primary" disabled={ruleSaving}>{ruleSaving?"Saving...":"Save Changes"}</button>:<><button type="submit" name="postingMode" value="recognize" className="bank-btn bank-btn-light" disabled={ruleSaving}>Post Manually</button><button type="submit" name="postingMode" value="auto_post" className="bank-btn bank-btn-primary" disabled={ruleSaving}>Post Automatically</button></>}</div></form></section></div>}

    {duplicateReview && <div className="bank-modal-backdrop"><section className="bank-import-modal bank-duplicate-review-modal" role="dialog" aria-modal="true" aria-labelledby="bank-duplicate-review-title">
      <div className="bank-modal-heading"><div><h2 id="bank-duplicate-review-title">Remove Duplicate Transactions</h2><p>Review matching groups. Posted vouchers are retained; only unposted, unmatched copies can be selected for removal.</p></div><button type="button" className="bank-icon-button" onClick={()=>setDuplicateReview(null)}><FiX/></button></div>
      <div className="bank-delete-warning"><FiAlertCircle/><span>Matching uses the same bank account, transaction date, normalized narration, debit/credit direction and amount. Check each group before continuing; two genuine payments can sometimes have identical details.</span></div>
      <div className="bank-duplicate-review-summary">{duplicateReview.duplicateGroups} duplicate group(s) found across {duplicateReview.scannedCount} transaction(s). {selectedDuplicateIds.length} unposted transaction(s) selected for removal.</div>
      <div className="bank-duplicate-review-list">
        {duplicateReview.groups.length ? duplicateReview.groups.map((group,index)=><section className="bank-duplicate-group" key={group.key}>
          <div className="bank-duplicate-group-heading"><strong>Duplicate Group {index+1}</strong><span>{group.accountName} · {group.date}</span></div>
          <div className="bank-duplicate-group-description">{group.narration}</div>
          <div className="bank-duplicate-group-amount">{group.direction} · {money(group.amount)}</div>
          {group.keepRows.map(row=><div className="bank-duplicate-row bank-duplicate-keep" key={row.id}><span className="bank-duplicate-state"><FiCheckCircle/> KEEP</span><div><strong>{row.narration || row.description || "Bank transaction"}</strong><small>{row.date} · {row.status}{row.raw?.matched_voucher_id ? " · Voucher linked" : ""}{row.raw?.matched_voucher_id ? " · "+row.raw.matched_voucher_id : ""}</small></div></div>)}
          {group.removableRows.map(row=><label className="bank-duplicate-row bank-duplicate-remove" key={row.id}><input type="checkbox" checked={selectedDuplicateIds.includes(row.id)} onChange={()=>toggleDuplicateRemoval(row.id)}/><span className="bank-duplicate-state"><FiTrash2/> REMOVE</span><div><strong>{row.narration || row.description || "Bank transaction"}</strong><small>{row.date} · {row.status} · Not linked to a voucher</small></div></label>)}
        </section>) : <div className="bank-duplicate-empty"><FiSearch/><strong>No removable duplicate groups found</strong><span>SYD scanned {duplicateReview.scannedCount} loaded transaction(s). Try All Bank Accounts or check that duplicate entries have the same date, narration, debit/credit direction and amount.</span></div>}
      </div>
      {duplicateReview.protectedOnlyGroups>0&&<p className="bank-duplicate-protected-note">{duplicateReview.protectedOnlyGroups} additional duplicate group(s) contain only posted or voucher-linked transactions and are excluded.</p>}
      <div className="bank-modal-actions"><button type="button" className="bank-btn bank-btn-light" onClick={()=>setDuplicateReview(null)}>Cancel</button><button type="button" className="bank-btn bank-btn-danger" disabled={!selectedDuplicateIds.length} onClick={confirmDuplicateRemovalSelection}><FiTrash2/> Continue ({selectedDuplicateIds.length})</button></div>
    </section></div>}
    {deleteConfirm && <div className="bank-modal-backdrop"><section className="bank-import-modal bank-delete-modal" role="dialog" aria-modal="true" aria-labelledby="bank-delete-title"><div className="bank-modal-heading"><div><h2 id="bank-delete-title">{deleteConfirm.mode === "duplicate" ? "Remove " : "Delete "}{deleteConfirm.ids.length} transaction{deleteConfirm.ids.length===1?"":"s"}?</h2><p>{deleteConfirm.mode === "duplicate" ? "Only the selected unposted duplicate bank statement lines will be removed." : "This permanently removes the selected bank statement line" + (deleteConfirm.ids.length===1?"":"s") + " from this company."}</p></div><button type="button" className="bank-icon-button" disabled={deletingIds.length>0} onClick={()=>setDeleteConfirm(null)}><FiX/></button></div><div className="bank-delete-warning"><FiAlertCircle/><span>Only unposted and unmatched statement lines can be deleted. Linked accounting vouchers are protected and will never be deleted by this action.</span></div><div className="bank-modal-actions"><button type="button" className="bank-btn bank-btn-light" disabled={deletingIds.length>0} onClick={()=>setDeleteConfirm(null)}>Cancel</button><button type="button" className="bank-btn bank-btn-danger" disabled={deletingIds.length>0} onClick={deleteSelectedTransactions}><FiTrash2/>{deletingIds.length?"Deleting...":deleteConfirm.mode === "duplicate" ? "Remove Duplicates" : "Delete Transactions"}</button></div></section></div>}

    {notice && <div className="banking-notice"><FiCheckCircle/><span>{notice}</span><button onClick={() => setNotice("")}><FiX/></button></div>}

    {tab === "Overview" && <section className="banking-content">
      <div className="banking-metrics">
        <Metric icon={<FiCreditCard/>} label="Connected Bank Accounts" value={realAccounts.length} hint="Saved" tone="blue"/>
        <Metric icon={<FiFileText/>} label="Unclassified Transactions" value={transactions.filter(x => x.status === "Unclassified").length} hint="Needs Action" tone="orange"/>
        <Metric icon={<FiClock/>} label="Pending Reconciliation" value={transactions.filter(x=>x.status!=="Posted").length} hint="Imported" tone="pink"/>
        <Metric icon={<FiCheckCircle/>} label="Last Import" value={transactions.length} hint="Loaded" tone="green"/>
      </div>
      <section className="bank-balance-summary" aria-label="Bank balance summary">
        <div className="bank-balance-summary-heading"><div><h2>Bank Balance Summary</h2><p>Consolidated across all connected bank accounts and imported transactions</p></div></div>
        <div className="bank-balance-metrics">
          <Metric icon={<FiArrowDownLeft/>} label="Opening Balance" value={balanceMoney(bankBalanceSummary.openingBalance)} hint="Bank ledger opening balances" tone="blue"/>
          <Metric icon={<FiArrowDownLeft/>} label="Total Credits" value={balanceMoney(bankBalanceSummary.totalCredits)} hint="Imported credit transactions" tone="green"/>
          <Metric icon={<FiArrowUpRight/>} label="Total Debits" value={balanceMoney(bankBalanceSummary.totalDebits)} hint="Imported debit transactions" tone="orange"/>
          <Metric icon={<FiCreditCard/>} label="Calculated Closing Balance" value={balanceMoney(bankBalanceSummary.closingBalance)} hint="Opening + Credits − Debits" tone="purple"/>
        </div>
      </section>
      <div className="banking-overview-grid">
        <section className="bank-card bank-accounts-card"><div className="bank-card-heading"><div><h2>Bank Accounts ({realAccounts.length})</h2><p>Your saved business accounts</p></div><button className="bank-text-button" onClick={() => setTab("Bank Accounts")}>View all <FiArrowRight/></button></div>
          <div className="bank-table-wrap"><table className="bank-table"><thead><tr><th>Bank Account</th><th>Account No.</th><th>Bank Type</th><th>Transactions</th><th>Action</th></tr></thead><tbody>{realAccounts.map(row=><tr key={row.id}><td><strong>{row.bank_name}</strong></td><td>{row.account_number_masked||"—"}</td><td>{row.account_type||"Bank Account"}</td><td>{transactions.filter(t=>t.accountId===row.id).length}</td><td><button className="bank-text-button" onClick={()=>{setAccount(row.id);setTab("Transactions");}}>View transactions</button></td></tr>)}</tbody></table>{!realAccounts.length&&<div className="bank-empty">No saved bank accounts yet. Add a bank account to get started.</div>}</div>
        </section>
        <section className="bank-card bank-trend-card"><div className="bank-card-heading"><div><h2>Bank Balance Trend</h2><p>Consolidated closing balance</p></div><span className="bank-period">Apr – Jul</span></div><div className="bank-chart"><div className="bank-chart-y"><span>60L</span><span>45L</span><span>30L</span><span>15L</span><span>0</span></div><svg viewBox="0 0 420 190" role="img" aria-label="Bank balance trend chart"><defs><linearGradient id="bankFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#7550e8" stopOpacity=".22"/><stop offset="100%" stopColor="#7550e8" stopOpacity="0"/></linearGradient></defs><path d="M0 145 C45 138 55 112 92 119 S150 126 184 94 S245 111 280 70 S340 82 420 22 L420 180 L0 180Z" fill="url(#bankFill)"/><path d="M0 145 C45 138 55 112 92 119 S150 126 184 94 S245 111 280 70 S340 82 420 22" fill="none" stroke="#7047e8" strokeWidth="3" strokeLinecap="round"/><circle cx="420" cy="22" r="5" fill="#7047e8"/></svg></div><div className="bank-chart-x"><span>Apr</span><span>May</span><span>Jun</span><span>Jul</span></div></section>
      </div>
      <section className="bank-card bank-recent-card"><div className="bank-card-heading"><div><h2>Recent Bank Transactions</h2><p>Latest activity across connected accounts</p></div><button className="bank-text-button" onClick={() => setTab("Transactions")}>View transactions <FiArrowRight/></button></div><TransactionTable rows={transactions.slice(0,4)} compact/></section>
    </section>}

    {tab === "Transactions" && <section className="banking-content">
      <div className="banking-section-title"><div><h2>Bank Transactions – Classify & Post</h2><p>Review imported statement lines and map each transaction to the correct accounting entry.</p></div><div className="banking-heading-actions"><button className="bank-btn bank-btn-light" onClick={() => setNotice("Auto-classification preview completed. Review the suggested categories before posting.")}><FiZap/> Auto-Classify</button><button className="bank-btn bank-btn-light" disabled={!transactions.length || deletingIds.length>0} onClick={findAndSelectDuplicateTransactions}><FiSearch/> Find Duplicates</button><button className="bank-btn bank-btn-light" disabled={!transactions.length || deletingIds.length>0} onClick={openRemoveDuplicateWorkflow}><FiTrash2/> Remove Duplicates</button><button className="bank-btn bank-btn-light" disabled={!selected.length || deletingIds.length>0} onClick={()=>requestDeleteTransactions(selected)}><FiTrash2/> Delete Selected ({selected.length})</button><button className="bank-btn bank-btn-primary" disabled={!selectedPostableCount || deletingIds.length>0} onClick={postSelected}><FiCheck/> Post Selected ({selectedPostableCount})</button></div></div>
      <div className="bank-filter-bar"><select value={account} onChange={e=>setAccount(e.target.value)}><option value="">All Bank Accounts</option>{realAccounts.map(a=><option key={a.id} value={a.id}>{a.bank_name} {a.account_number_masked||""}</option>)}</select><label className="bank-date-filter"><FiCalendar/><span>01 Apr 2025 – 11 Jul 2026</span><FiChevronDown/></label><select value={filter} onChange={e => setFilter(e.target.value)}><option>All Transactions</option><option>Unclassified</option><option>To Post</option><option>Posted</option><option>Journal Posted</option><option>Check Duplicate</option><option>Needs Review</option></select><label className="bank-search"><FiSearch/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search narration, amount..."/></label></div>
      <div className="banking-status-tabs"><button className="active">All ({transactions.length})</button><button onClick={() => setFilter("Unclassified")}>Unclassified ({transactions.filter(x=>x.status==="Unclassified").length})</button><button onClick={() => setFilter("To Post")}>To Post ({transactions.filter(x=>x.status==="To Post").length})</button><button onClick={() => setFilter("Posted")}>Posted ({transactions.filter(x=>x.status==="Posted").length})</button><button onClick={() => setFilter("Journal Posted")}>Journal Posted ({transactions.filter(x=>x.status==="Journal Posted").length})</button><button onClick={() => setFilter("Check Duplicate")}>Check Duplicate ({transactions.filter(x=>x.status==="Check Duplicate").length})</button></div>
      <section className="bank-card"><TransactionTable rows={visibleTransactions} selected={selected} onToggle={toggleSelected} onToggleAll={toggleSelectedMany} onDeleteRow={row=>requestDeleteTransactions([row.id])} deletingIds={deletingIds} onChange={updateTransaction} rememberRule={rememberTransactionRule} editRule={editTransactionRule} removeRule={removeTransactionRule} onPost={postOneTransaction} postingIds={postingIds} ledgers={accountLedgers}/></section>
      <p className="banking-footnote"><FiAlertCircle/> Save a classification rule first. Manual rules require clicking Post in the Status column; Auto-Post rules are reserved for eligible matches.</p>
    </section>}

    {tab === "Reconciliation" && <section className="banking-content">
      <div className="banking-section-title"><div><h2>Bank Reconciliation</h2><p>Match statement transactions with accounting book entries.</p></div><button className="bank-btn bank-btn-primary" onClick={() => setReconMatched(true)}><FiRefreshCw/> Reconcile Now</button></div>
      <div className="bank-recon-controls"><label><span>Bank Account</span><select><option>HDFC Current Account (•••• 5678)</option><option>SBI Current Account (•••• 9012)</option><option>ICICI Current Account (•••• 4567)</option></select></label><label><span>Reconciliation Period</span><select value={period} onChange={e=>setPeriod(e.target.value)}><option>Apr 2025</option><option>May 2025</option><option>Jun 2025</option><option>Jul 2026</option></select></label><button className="bank-btn bank-btn-light"><FiDownload/> Download Report</button></div>
      <div className="banking-metrics recon-metrics"><Metric icon={<FiCreditCard/>} label="Bank Statement Balance" value="₹48,76,230.00" tone="blue"/><Metric icon={<FiBookOpenIcon/>} label="Book Balance" value="₹48,51,230.00" tone="purple"/><Metric icon={<FiCheckCircle/>} label="Matched" value={reconMatched ? "₹48,76,230.00" : "₹48,51,230.00"} tone="green"/><Metric icon={<FiAlertCircle/>} label="Unmatched (Statement)" value={reconMatched ? "₹0.00" : "₹25,000.00"} tone="orange"/><Metric icon={<FiX/>} label="Unmatched (Book)" value="₹0.00" tone="pink"/></div>
      <div className="banking-status-tabs"><button className="active">Unmatched in Bank (1)</button><button>Unmatched in Books (0)</button><button>Matched (312)</button></div>
      <section className="bank-card"><div className="bank-table-wrap"><table className="bank-table"><thead><tr><th></th><th>Date</th><th>Narration</th><th>Amount</th><th>Action</th></tr></thead><tbody>{reconMatched ? <tr><td colSpan="5" className="bank-empty"><FiCheckCircle/> All statement entries in this period are matched.</td></tr> : <tr><td><input type="checkbox"/></td><td>11 Jul 2025</td><td><strong>NEFT – ABC Transport</strong></td><td className="bank-negative">−₹25,000.00</td><td><button className="bank-btn bank-btn-primary bank-btn-small" onClick={() => setNotice("Match transaction panel is ready for the selected bank line.")}>Match</button></td></tr>}</tbody></table></div></section>
    </section>}

    {tab === "Bank Accounts" && <section className="banking-content">
      <div className="banking-section-title"><div><h2>Bank Accounts</h2><p>Manage the bank accounts linked to {currentCompany?.company_name || "your company"}.</p></div><button className="bank-btn bank-btn-primary" onClick={() => setAccountModal(true)}><FiPlus/> Add Bank Account</button></div>
      <BulkTransactionImport kind="bank-accounts" />

      {accountModal && <div className="bank-modal-backdrop"><section className="bank-import-modal" role="dialog" aria-modal="true"><div className="bank-modal-heading"><div><h2>Add Bank Account</h2><p>Creates a bank ledger and stores account details.</p></div><button className="bank-icon-button" onClick={()=>setAccountModal(false)}><FiX/></button></div><form className="bank-account-form" onSubmit={saveBankAccount}><label>Bank Name<input required value={accountForm.bank_name} onChange={e=>setAccountForm({...accountForm,bank_name:e.target.value})}/></label><label>Account Holder<input value={accountForm.account_holder_name} onChange={e=>setAccountForm({...accountForm,account_holder_name:e.target.value})}/></label><label>Account Number<input value={accountForm.account_number} onChange={e=>setAccountForm({...accountForm,account_number:e.target.value})}/></label><label>IFSC<input value={accountForm.ifsc} onChange={e=>setAccountForm({...accountForm,ifsc:e.target.value})}/></label><label>Branch<input value={accountForm.branch_name} onChange={e=>setAccountForm({...accountForm,branch_name:e.target.value})}/></label><label>Account Type<select value={accountForm.account_type} onChange={e=>setAccountForm({...accountForm,account_type:e.target.value})}><option>Current</option><option>Savings</option><option>OD</option><option>CC</option></select></label><div className="bank-modal-actions"><button type="button" className="bank-btn bank-btn-light" onClick={()=>setAccountModal(false)}>Cancel</button><button className="bank-btn bank-btn-primary" disabled={accountSaving}>{accountSaving?"Saving...":"Save Account"}</button></div></form></section></div>}
      {realAccounts.length>0 && <div className="bank-card" style={{marginBottom:16,padding:12}}><strong>Saved bank accounts ({realAccounts.length})</strong><ul>{realAccounts.map(a=><li key={a.id}>{a.bank_name} — {a.account_number_masked||"No account number"} ({a.account_type})</li>)}</ul></div>}
      <div className="bank-account-grid">{realAccounts.map(row=><article className="bank-card bank-account-tile real-bank-account" key={row.id}><div className="bank-logo real-bank-logo">{(row.bank_name||"Bank").split(" ").map(x=>x[0]).join("").slice(0,3).toUpperCase()}</div><div className="bank-account-status"><span className="bank-dot"/> Saved</div><h3>{row.bank_name}</h3><p>{row.account_number_masked||"Account details hidden"} · {row.account_type||"Bank"}</p><div className="bank-account-balance"><span>Imported transactions</span><strong>{transactions.filter(t=>t.accountId===row.id).length}</strong></div><div className="bank-account-actions"><button onClick={()=>{setAccount(row.id);setTab("Transactions")}}>View transactions</button><button onClick={()=>{setManualAccountId(row.id);setShowImport(true);}}>Import statement</button></div></article>)}</div>
    </section>}

    {tab === "Settings" && <section className="banking-content">
      <div className="banking-section-title"><div><h2>Banking Settings</h2><p>Manage bank connections, categorisation and reconciliation preferences.</p></div></div>
      <div className="banking-settings-tabs">{["Bank Accounts","Account Aggregator","Transaction Rules","Reconciliation Rules"].map(x=><button key={x} className={settingsTab===x?"active":""} onClick={()=>setSettingsTab(x)}>{x}</button>)}</div>
      {settingsTab==="Account Aggregator" ? <section className="bank-card bank-aggregator-settings"><div className="bank-aggregator-intro"><div className="bank-aggregator-icon"><FiLink/></div><div><h3>Account Aggregator Connections</h3><p>Securely connect and manage bank accounts through an RBI-regulated Account Aggregator partner.</p></div></div>{bankAccounts.map(x=><div className="bank-connection-row" key={x.name}><div className={"bank-logo "+x.color}>{x.bank.split(" ").map(y=>y[0]).join("").slice(0,3)}</div><div><strong>{x.bank}</strong><small>Last sync: 11 Jul 2026 · 10:24 AM</small></div><span className="bank-connected">Connected</span><button className="bank-icon-button"><FiRefreshCw/></button></div>)}<button className="bank-btn bank-btn-primary" onClick={()=>setShowImport(true)}><FiPlus/> Connect Another Bank</button></section> : <section className="bank-card bank-settings-placeholder"><FiSettings/><h3>{settingsTab}</h3><p>Configure company-specific {settingsTab.toLowerCase()} for automatic bank processing.</p><button className="bank-btn bank-btn-light" onClick={()=>setNotice("Settings editor will be enabled with the banking database configuration.")}>Configure Rules</button></section>}
    </section>}

    {showImport && <div className="bank-modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowImport(false);}}><section className="bank-import-modal" role="dialog" aria-modal="true" aria-labelledby="bank-import-title">
      <div className="bank-modal-heading"><div><div className="banking-eyebrow">BANKING</div><h2 id="bank-import-title">Manual CSV Statement Import</h2><p>Choose a saved bank account and upload a CSV statement.</p></div><button className="bank-icon-button" onClick={()=>setShowImport(false)}><FiX/></button></div>
      <label className="bank-recon-controls"><span>Bank Account</span><select value={manualAccountId} onChange={e=>setManualAccountId(e.target.value)}><option value="">Select account...</option>{realAccounts.map(a=><option key={a.id} value={a.id}>{a.bank_name} {a.account_number_masked||""}</option>)}</select></label>
      <div className="bank-template-actions"><button type="button" className="bank-btn bank-btn-light" onClick={downloadBankStatementTemplate}><FiDownload/> Download Excel-compatible Template</button><small>Open in Excel, arrange/paste bank data into matching columns, save as CSV, then upload.</small></div><label className="bank-file-drop"><FiUploadCloud/><b>{manualFile?.name||"Choose CSV statement"}</b><small>CSV template · Date, Description, Reference, Debit, Credit, Amount</small><input type="file" accept=".csv,text/csv" onChange={async e=>{const file=e.target.files?.[0];setManualFile(file||null);await parseManualCsv(file);}}/></label>
      {manualError&&<p className="banking-footnote">{manualError}</p>}
      {parsedLines.length>0&&<div><strong>{parsedLines.length} rows parsed and ready</strong><div className="bank-table-wrap"><table className="bank-table"><thead><tr><th>Date</th><th>Description</th><th>Reference</th><th>Dr/Cr</th><th>Amount</th></tr></thead><tbody>{parsedLines.slice(0,10).map((r,i)=><tr key={i}><td>{r.statement_date}</td><td>{r.narration}</td><td>{r.reference_number||"-"}</td><td>{r.direction}</td><td>{money(r.amount)}</td></tr>)}</tbody></table></div>{parsedLines.length>10&&<small>Preview limited to first 10 rows.</small>}</div>}
      <div className="bank-modal-actions"><button className="bank-btn bank-btn-light" onClick={()=>setShowImport(false)}>Cancel</button><button className="bank-btn bank-btn-primary" disabled={!manualAccountId||!parsedLines.length||manualSaving} onClick={importManualCsv}>{manualSaving?"Importing...":"Import Transactions"} <FiArrowRight/></button></div>
    </section></div>}  </main>;
}

function Metric({icon,label,value,hint,tone="blue"}) { return <article className="bank-metric"><div className={"bank-metric-icon "+tone}>{icon}</div><div className="bank-metric-copy"><span>{label}</span><strong>{value}</strong><small className={tone}>{hint}</small></div></article>; }
function TransactionTable({rows,selected=[],onToggle,onToggleAll,onDeleteRow,deletingIds=[],onChange,rememberRule,editRule,removeRule,onPost,postingIds=[],compact=false,ledgers=[]}) {
  const [openFilter,setOpenFilter]=useState("");
  const [openRuleMenu,setOpenRuleMenu]=useState("");
  const [columnFilters,setColumnFilters]=useState({dateFrom:"",dateTo:"",descriptionMode:"contains",description:"",reference:"",amountDirection:"all",amountMin:"",amountMax:"",type:"",ledger:"",intelligence:"",status:[]});
  const setColumnFilter=(key,value)=>setColumnFilters(current=>({...current,[key]:value}));
  const activeFilterCount=Object.entries(columnFilters).filter(([key,value])=>value!==""&&!(key==="descriptionMode"&&value==="contains")&&!(key==="amountDirection"&&value==="all")).length;
  const filteredRows=useMemo(()=>rows.filter(row=>{
    const date=String(row.date||"").slice(0,10);
    if(columnFilters.dateFrom&&date<columnFilters.dateFrom)return false;
    if(columnFilters.dateTo&&date>columnFilters.dateTo)return false;
    const description=String(row.narration||row.description||"").toLowerCase();
    const terms=columnFilters.description.split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
    if(terms.length){
      if(columnFilters.descriptionMode==="contains"&&!terms.some(term=>description.includes(term)))return false;
      if(columnFilters.descriptionMode==="containsAll"&&!terms.every(term=>description.includes(term)))return false;
      if(columnFilters.descriptionMode==="excludes"&&terms.some(term=>description.includes(term)))return false;
      if(columnFilters.descriptionMode==="exact"&&!terms.some(term=>description===term))return false;
    }
    const reference=String(row.reference||row.ref||"").toLowerCase();
    if(columnFilters.reference&&!reference.includes(columnFilters.reference.toLowerCase()))return false;
    const direction=row.amount<0?"debit":"credit";
    if(columnFilters.amountDirection!=="all"&&direction!==columnFilters.amountDirection)return false;
    const amount=Math.abs(Number(row.amount)||0);
    if(columnFilters.amountMin!==""&&amount<Number(columnFilters.amountMin))return false;
    if(columnFilters.amountMax!==""&&amount>Number(columnFilters.amountMax))return false;
    if(columnFilters.type&&!String(row.type||"").toLowerCase().includes(columnFilters.type.toLowerCase()))return false;
    if(columnFilters.ledger&&!String(row.ledger||"").toLowerCase().includes(columnFilters.ledger.toLowerCase()))return false;
    const intelligence=[row.intelligence?.ledger?.ledger_name,row.intelligence?.source,row.intelligence?.explanation].join(" ").toLowerCase();
    if(columnFilters.intelligence&&!intelligence.includes(columnFilters.intelligence.toLowerCase()))return false;
    if(columnFilters.status.length&&!columnFilters.status.includes(String(row.status||"")))return false;
    return true;
  }),[rows,columnFilters]);
  const clearFilters=()=>setColumnFilters({dateFrom:"",dateTo:"",descriptionMode:"contains",description:"",reference:"",amountDirection:"all",amountMin:"",amountMax:"",type:"",ledger:"",intelligence:"",status:""});
  const selectableRows=filteredRows.filter(row=>!["Posted","Journal Posted"].includes(row.status)&&!row.raw?.matched_voucher_id);
  const allSelectableSelected=selectableRows.length>0&&selectableRows.every(row=>selected.includes(row.id));
  const filterButton=(key,label)=><button type="button" className={"bank-column-filter-button "+(openFilter===key?"active":"") } aria-label={"Filter "+label} title={"Filter "+label} onClick={()=>setOpenFilter(current=>current===key?"":key)}><FiFilter/></button>;
  const input=(label,key,placeholder="",type="text")=><label className="bank-column-filter-field"><span>{label}</span><input type={type} value={columnFilters[key]} placeholder={placeholder} onChange={e=>setColumnFilter(key,e.target.value)}/></label>;
  const filterPanel=()=>!compact&&openFilter?<div className="bank-column-filter-panel">
    <div className="bank-column-filter-panel-heading"><strong>Filter {({date:"Date",description:"Description",reference:"Bank Reference",amount:"Amount",type:"Type / Purpose",ledger:"Accounting Ledger",intelligence:"Intelligence",status:"Status"})[openFilter]}</strong><button type="button" onClick={()=>setOpenFilter("")} aria-label="Close filter"><FiX/></button></div>
    {openFilter==="date"&&<div className="bank-column-filter-grid">{input("From date","dateFrom","", "date")}{input("To date","dateTo","", "date")}</div>}
    {openFilter==="description"&&<div className="bank-column-filter-grid"><label className="bank-column-filter-field"><span>Match condition</span><select value={columnFilters.descriptionMode} onChange={e=>setColumnFilter("descriptionMode",e.target.value)}><option value="contains">Contains any keyword</option><option value="containsAll">Contains all keywords</option><option value="excludes">Does not contain</option><option value="exact">Exact description</option></select></label>{input("Keyword(s) — separate with commas","description","NEFT, JHARENDE")}</div>}
    {openFilter==="reference"&&input("Bank reference contains","reference","UTR / cheque / reference")}
    {openFilter==="amount"&&<div className="bank-column-filter-grid"><label className="bank-column-filter-field"><span>Transaction direction</span><select value={columnFilters.amountDirection} onChange={e=>setColumnFilter("amountDirection",e.target.value)}><option value="all">Debit and Credit</option><option value="debit">Debit only</option><option value="credit">Credit only</option></select></label>{input("Minimum amount (₹)","amountMin","0","number")}{input("Maximum amount (₹)","amountMax","No limit","number")}</div>}
    {openFilter==="type"&&<div className="bank-column-filter-grid"><label className="bank-column-filter-field"><span>Type / Purpose contains</span><select value={columnFilters.type} onChange={e=>setColumnFilter("type",e.target.value)}><option value="">All types</option>{categories.filter(x=>x!=="Unclassified").map(x=><option key={x} value={x}>{x}</option>)}</select></label></div>}
    {openFilter==="ledger"&&input("Ledger name contains","ledger","Search ledger name")}
    {openFilter==="intelligence"&&input("Suggestion / source contains","intelligence","Ledger, rule or source")}
    {openFilter==="status"&&<div className="bank-status-filter-list">
      <label className="bank-status-filter-option bank-status-filter-all"><input type="checkbox" checked={columnFilters.status.length===6} onChange={e=>setColumnFilter("status",e.target.checked?["Unclassified","To Post","Posted","Journal Posted","Check Duplicate","Needs Review"]:[])}/><span>Select all statuses</span></label>
      {["Unclassified","To Post","Posted","Journal Posted","Check Duplicate","Needs Review"].map(status=><label className="bank-status-filter-option" key={status}><input type="checkbox" checked={columnFilters.status.includes(status)} onChange={e=>setColumnFilter("status",e.target.checked?[...columnFilters.status,status]:columnFilters.status.filter(value=>value!==status))}/><span>{status}</span></label>)}
    </div>}
    <div className="bank-column-filter-actions"><span>{filteredRows.length.toLocaleString("en-IN")} matching rows</span><button type="button" className="bank-btn bank-btn-light bank-btn-small" onClick={()=>{if(openFilter==="date"){setColumnFilter("dateFrom","");setColumnFilter("dateTo","");}else if(openFilter==="description"){setColumnFilter("description","");setColumnFilter("descriptionMode","contains");}else if(openFilter==="reference")setColumnFilter("reference","");else if(openFilter==="amount"){setColumnFilter("amountDirection","all");setColumnFilter("amountMin","");setColumnFilter("amountMax","");}else setColumnFilter(openFilter==="type"?"type":openFilter==="ledger"?"ledger":openFilter==="intelligence"?"intelligence":"status",openFilter==="status"?[]:"");}}>Clear this filter</button><button type="button" className="bank-btn bank-btn-primary bank-btn-small" onClick={()=>setOpenFilter("")}>Apply</button></div>
  </div>:null;
  return <div className="bank-transactions-filter-shell">
    {!compact&&<div className="bank-column-filter-toolbar"><span>{filteredRows.length.toLocaleString("en-IN")} of {rows.length.toLocaleString("en-IN")} transactions</span>{activeFilterCount>0&&<><span className="bank-filter-active-count">{activeFilterCount} active filter{activeFilterCount===1?"":"s"}</span><button type="button" className="bank-clear-filters" onClick={clearFilters}>Clear all filters</button></>}</div>}
    {filterPanel()}
    <div className="bank-table-wrap"><table className="bank-table bank-transactions-table"><thead><tr>{!compact&&<th><input type="checkbox" checked={allSelectableSelected} disabled={!selectableRows.length} onChange={()=>onToggleAll?.(selectableRows.map(row=>row.id))} aria-label="Select all deletable transactions" title="Select all unposted and unmatched transactions in this filtered list"/></th>}<th><span className="bank-filter-heading">Date {!compact&&filterButton("date","Date")}</span></th><th><span className="bank-filter-heading">Narration / Description {!compact&&filterButton("description","Description")}</span></th><th><span className="bank-filter-heading">Bank Ref. {!compact&&filterButton("reference","Bank Reference")}</span></th><th><span className="bank-filter-heading">Amount (₹) {!compact&&filterButton("amount","Amount")}</span></th><th><span className="bank-filter-heading">Type / Purpose {!compact&&filterButton("type","Type / Purpose")}</span></th><th><span className="bank-filter-heading">Accounting Mapping {!compact&&filterButton("ledger","Accounting Ledger")}</span></th><th><span className="bank-filter-heading">Intelligence Suggestion {!compact&&filterButton("intelligence","Intelligence")}</span></th><th><span className="bank-filter-heading">Status {!compact&&filterButton("status","Status")}</span></th>{!compact&&<th>Action</th>}</tr></thead><tbody>{filteredRows.map(row=><tr key={row.id}>{!compact&&<td><input type="checkbox" checked={selected.includes(row.id)} disabled={["Posted","Journal Posted"].includes(row.status)||Boolean(row.raw?.matched_voucher_id)} onChange={()=>onToggle?.(row.id)} aria-label={"Select "+row.narration}/></td>}<td>{row.date}</td><td><strong>{row.narration}</strong></td><td>{row.ref}</td><td className={row.amount<0?"bank-negative":"bank-positive"}>{row.amount<0?"−":"+"}{money(row.amount)}</td><td>{compact?row.type:<select value={row.type} onChange={e=>onChange?.(row.id,"type",e.target.value)}>{categories.map(x=><option key={x}>{x}</option>)}</select>}</td><td>{compact?row.ledger:<select className="bank-ledger-input" value={row.ledgerId||""} onChange={e=>onChange?.(row.id,"ledgerId",e.target.value)}><option value="">Select ledger...</option>{ledgers.map(l=><option key={l.id} value={l.id}>{l.ledger_name}{l.ledger_code? " ("+l.ledger_code+")":""}</option>)}</select>}</td><td>{!compact&&row.intelligence?.ledger&&!row.ledgerId?<div className="bank-intelligence-suggestion"><small>Suggest: {row.intelligence.ledger.ledger_name} · {Math.round(row.intelligence.confidence*100)}%<br/>{row.intelligence.source}</small><button type="button" className="bank-btn bank-btn-small bank-btn-light" onClick={()=>onChange?.(row.id,"ledgerId",row.intelligence.ledger.id)}>Use Suggestion</button></div>:!compact&&row.ledgerId?(row.intelligence?.autoApply&&row.intelligence?.ruleMatchValue?<div className="bank-rule-menu-wrap"><button type="button" className="bank-btn bank-btn-small bank-btn-light bank-rule-saved-button" onClick={()=>setOpenRuleMenu(current=>current===row.id?"":row.id)}>Rule Saved <FiMoreVertical/></button>{openRuleMenu===row.id&&<div className="bank-rule-menu"><button type="button" onClick={()=>{setOpenRuleMenu("");editRule?.(row);}}>Edit Rule</button><button type="button" className="danger" onClick={()=>{setOpenRuleMenu("");removeRule?.(row);}}>Remove Rule</button></div>}</div>:<button type="button" className="bank-btn bank-btn-small bank-btn-light" onClick={()=>rememberRule?.(row)}>Save Rule</button>):null}</td><td>{row.status==="To Post"&&!compact?<button type="button" className="bank-btn bank-btn-small bank-btn-primary" disabled={postingIds.includes(row.id)} onClick={()=>onPost?.(row)}>{postingIds.includes(row.id)?"Posting...":"Post"}</button>:<span className={"bank-status "+row.status.toLowerCase().replaceAll(" ","-")}>{row.status}</span>}</td>{!compact&&<td><button type="button" className="bank-delete-row" disabled={deletingIds.includes(row.id)||["Posted","Journal Posted"].includes(row.status)||Boolean(row.raw?.matched_voucher_id)} onClick={()=>onDeleteRow?.(row)} aria-label={"Delete "+row.narration} title={row.raw?.matched_voucher_id||["Posted","Journal Posted"].includes(row.status)?"Linked accounting transactions cannot be deleted":"Delete bank statement transaction"}><FiTrash2/></button></td>}</tr>)}</tbody></table>{!filteredRows.length&&<div className="bank-empty">No transactions match your filters.</div>}</div>
  </div>;
}
function FiBookOpenIcon(){return <FiFileText/>;}
