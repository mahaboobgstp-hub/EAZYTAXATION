import jsPDF from "jspdf";

const amount = value => Number(value || 0);
const money = value => amount(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clean = value => String(value || "").replace(/[\\r\\n]+/g, " ").trim();
const dateLabel = value => value ? new Date(value + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const rgb = value => Array.isArray(value) ? value : [parseInt(value.slice(1,3),16), parseInt(value.slice(3,5),16), parseInt(value.slice(5,7),16)];

export function downloadCustomerStatementPdf({ company = {}, ledger, fromDate, toDate, vouchers = [], lines = [], groups = [] }) {
  if (!ledger) throw new Error("Select a ledger before downloading its statement.");
  const voucherMap = new Map(vouchers.filter(v => v.status === "Posted").map(v => [v.id, v]));
  const allLines = lines.filter(line => line.ledger_id === ledger.id)
    .map(line => ({ line, voucher: voucherMap.get(line.voucher_id) }))
    .filter(item => item.voucher)
    .sort((a,b) => String(a.voucher.voucher_date).localeCompare(String(b.voucher.voucher_date)) || String(a.voucher.voucher_number).localeCompare(String(b.voucher.voucher_number)));
  const openingBase = amount(ledger.opening_balance) * (ledger.opening_balance_type === "Credit" ? -1 : 1);
  const priorMovement = allLines.filter(x => x.voucher.voucher_date < fromDate)
    .reduce((sum,x) => sum + amount(x.line.debit) - amount(x.line.credit), 0);
  const opening = openingBase + priorMovement;
  const rows = allLines.filter(x => x.voucher.voucher_date >= fromDate && x.voucher.voucher_date <= toDate);
  const debitTotal = rows.reduce((sum,x) => sum + amount(x.line.debit), 0);
  const creditTotal = rows.reduce((sum,x) => sum + amount(x.line.credit), 0);
  const closing = opening + debitTotal - creditTotal;
  const group = groups.find(g => g.id === ledger.group_id);
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  const pageW = 210, margin = 9, contentW = pageW - margin * 2;
  const navy = [20,36,58], muted = [102,117,138], purple = [91,63,209], rule = [226,231,239];
  const green = [19,132,91], red = [181,71,71], white = [255,255,255];
  const rawCompanyName = clean(company.company_name || "Company");
  // Use the registered company name for Asian Foundries when its GSTIN matches,
  // preventing malformed/misspelled company master text from reaching PDF statements.
  const companyName = String(company.gstin || "").replace(/\\s/g, "").toUpperCase() === "37AAOCA1439J2ZE"
    ? "Asian Foundries Private Limited"
    : rawCompanyName;
  const companyAddress = clean([company.address, company.city, company.state, company.pincode].filter(Boolean).join(", "));
  const companyMeta = [company.gstin && "GSTIN: " + company.gstin, company.mobile || company.phone, company.email].filter(Boolean).join("  |  ");
  const statementNo = "SOA-" + new Date().toISOString().slice(0,10).replace(/-/g,"") + "-" + String(ledger.ledger_code || ledger.id.slice(0,6)).toUpperCase();
  const accountTitle = clean(ledger.ledger_name);
  const groupName = clean(group?.group_name || "General Ledger");
  const pageH = 297;
  let y = 0, running = opening, pageNo = 1;
  const drawHeader = () => {
    pdf.setFillColor(...navy); pdf.roundedRect(margin, 8, contentW, 39, 2.5, 2.5, "F");
    pdf.setFillColor(255,255,255); pdf.roundedRect(margin+6, 14, 12, 12, 2, 2, "F");
    pdf.setTextColor(...navy); pdf.setFont("helvetica","bold"); pdf.setFontSize(11); pdf.text("AF", margin+8.2, 22);
    pdf.setTextColor(...white); pdf.setFont("helvetica","bold"); pdf.setFontSize(11.5); pdf.text(companyName.toUpperCase(), margin+23, 18, { maxWidth: 122 });
    pdf.setFont("helvetica","normal"); pdf.setFontSize(7); pdf.setTextColor(218,226,240);
    if(companyAddress) pdf.text(companyAddress, margin+23, 23);
    if(companyMeta) pdf.text(companyMeta, margin+23, 27.5);
    pdf.setFont("helvetica","bold"); pdf.setFontSize(7); pdf.setTextColor(197,185,255);
    pdf.text("CUSTOMER ACCOUNT STATEMENT", margin+6, 33);
    pdf.setFontSize(17); pdf.setTextColor(...white); pdf.text("Statement of Account", margin+6, 42);
    pdf.setFont("helvetica","normal"); pdf.setFontSize(6.5); pdf.setTextColor(218,226,240);
    pdf.text("Account activity, receipts and outstanding balance", margin+6, 45);
    pdf.setFillColor(33,54,80); pdf.roundedRect(pageW-55, 12, 45, 24, 1.8, 1.8, "F");
    pdf.setFont("helvetica","bold"); pdf.setFontSize(5.5); pdf.setTextColor(184,197,214); pdf.text("STATEMENT NO.", pageW-52, 17);
    pdf.setFontSize(7.2); pdf.setTextColor(...white); pdf.text(statementNo, pageW-52, 21);
    pdf.setFontSize(5.5); pdf.setTextColor(184,197,214); pdf.text("STATEMENT DATE", pageW-52, 27);
    pdf.setFontSize(7.2); pdf.setTextColor(...white); pdf.text(dateLabel(new Date().toISOString().slice(0,10)), pageW-52, 32);
    y = 53;
    pdf.setDrawColor(...rule); pdf.setFillColor(255,255,255); pdf.roundedRect(margin,y,contentW,22,2,2,"FD");
    pdf.setFont("helvetica","bold"); pdf.setFontSize(6); pdf.setTextColor(...purple); pdf.text("ACCOUNT HOLDER",margin+4,y+5);
    pdf.setFontSize(10); pdf.setTextColor(...navy); pdf.text(accountTitle,margin+4,y+11);
    pdf.setFont("helvetica","normal"); pdf.setFontSize(6.3); pdf.setTextColor(...muted);
    const holderMeta = [ledger.ledger_code && "Ledger Code: "+ledger.ledger_code, ledger.gstin && "GSTIN: "+ledger.gstin, ledger.address].filter(Boolean).join("  |  ");
    if(holderMeta) pdf.text(pdf.splitTextToSize(holderMeta,contentW-8).slice(0,1),margin+4,y+16);
    pdf.setFont("helvetica","bold"); pdf.setFontSize(6); pdf.setTextColor(...purple); pdf.text("STATEMENT PERIOD",margin+contentW-58,y+5);
    pdf.setFontSize(8); pdf.setTextColor(...navy); pdf.text(dateLabel(fromDate)+"  —  "+dateLabel(toDate),margin+contentW-58,y+12);
    pdf.setFont("helvetica","normal"); pdf.setFontSize(6); pdf.setTextColor(...muted); pdf.text("Currency: Indian Rupee (INR)",margin+contentW-58,y+17);
    y += 27;
    const cardGap=2, cardW=(contentW-cardGap*3)/4, cardY=y, cardH=18;
    const cards=[
      ["OPENING BALANCE","Rs. "+money(Math.abs(opening)),opening<0?"Cr":"Dr",[234,240,248],navy],
      ["TOTAL SALES","Rs. "+money(debitTotal),"Sales invoices",[241,237,255],purple],
      ["TOTAL RECEIPTS","Rs. "+money(creditTotal),"Customer receipts",[232,246,240],green],
      ["CLOSING BALANCE",(closing<0?"-":"")+"Rs. "+money(Math.abs(closing)),closing<0?"Customer advance":"Amount due",[255,244,232],[166,90,20]]
    ];
    cards.forEach((c,i)=>{const x=margin+i*(cardW+cardGap);pdf.setFillColor(...c[3]);pdf.roundedRect(x,cardY,cardW,cardH,1.5,1.5,"F");pdf.setFont("helvetica","bold");pdf.setFontSize(5.2);pdf.setTextColor(...muted);pdf.text(c[0],x+2,cardY+4);pdf.setFontSize(8.1);pdf.setTextColor(...rgb(c[4]));pdf.text(c[1],x+2,cardY+10);pdf.setFont("helvetica","normal");pdf.setFontSize(5.3);pdf.setTextColor(...muted);pdf.text(c[2],x+2,cardY+15);});
    y += cardH + 7;
    drawTableHeader();
  };
  const col=[18,31,75,24,24,20];
  const xs=[margin]; for(let i=0;i<col.length;i++)xs.push(xs[i]+col[i]);
  const drawTableHeader=()=>{
    pdf.setFont("helvetica","bold");pdf.setFontSize(9);pdf.setTextColor(...navy);pdf.text("TRANSACTION DETAILS",margin,y);
    pdf.setFont("helvetica","normal");pdf.setFontSize(6);pdf.setTextColor(...muted);pdf.text("Chronological account activity with a running balance",margin,y+4);
    y+=8;
    pdf.setFillColor(238,241,247);pdf.roundedRect(margin,y,contentW,7,1,1,"F");
    const labels=["DATE","VOUCHER NO.","PARTICULARS","DEBIT (₹)","CREDIT (₹)","BALANCE"];
    pdf.setFont("helvetica","bold");pdf.setFontSize(5.5);pdf.setTextColor(79,93,115);
    labels.forEach((label,i)=>pdf.text(label,xs[i]+1.2,y+4.6));
    y+=7;
  };
  drawHeader();
  const rowH=5.8;
  rows.forEach(({line,voucher},index)=>{
    if(y+rowH>pageH-25){
      pdf.setFont("helvetica","normal");pdf.setFontSize(6);pdf.setTextColor(...muted);pdf.text("Continued on next page",pageW-margin,pageH-13,{align:"right"});
      pdf.addPage();pageNo++;drawHeader();
    }
    running += amount(line.debit)-amount(line.credit);
    if(index%2===0){pdf.setFillColor(250,251,253);pdf.rect(margin,y,contentW,rowH,"F");}
    pdf.setDrawColor(...rule);pdf.setLineWidth(.12);pdf.line(margin,y+rowH,margin+contentW,y+rowH);
    const voucherType = String(voucher.voucher_type || "").trim().toLowerCase();
    const sourceModule = String(voucher.source_module || "").trim().toLowerCase();
    const voucherNumber = clean(voucher.voucher_number);
    const narration = clean(line.line_narration || voucher.narration || "");
    let particulars = clean(line.line_narration || voucher.narration || voucher.voucher_type || "Accounting entry");

    const isSalesInvoice = sourceModule === "sales" || voucherType === "sales" || /^SI-/i.test(voucherNumber);
    const isReceipt = amount(line.credit) > 0 && (
      voucherType === "receipt" ||
      sourceModule === "bank" ||
      /^SRC-BAN-/i.test(voucherNumber) ||
      /payment received|bank deposit|deposit transfer|neft|rtgs/i.test(narration)
    );

    if (isSalesInvoice) {
      const invoiceNumber = clean(
        voucher.reference_number ||
        voucher.invoice_number ||
        voucher.source_reference ||
        voucherNumber.replace(/^SI-/i, "")
      );
      particulars = "Sales Invoice - " + invoiceNumber;
    } else if (isReceipt) {
      particulars = "Payment received";
    }

    const values=[dateLabel(voucher.voucher_date),voucherNumber,particulars,amount(line.debit)?money(line.debit):"—",amount(line.credit)?money(line.credit):"—",(running<0?"-":"")+money(Math.abs(running))];
    pdf.setFont("helvetica","normal");pdf.setFontSize(5.5);
    pdf.setTextColor(...navy);pdf.text(values[0],xs[0]+1.2,y+3.8);
    pdf.text(pdf.splitTextToSize(values[1],col[1]-2).slice(0,1),xs[1]+1.2,y+3.8);
    pdf.text(pdf.splitTextToSize(values[2],col[2]-2).slice(0,1),xs[2]+1.2,y+3.8);
    pdf.setTextColor(...(amount(line.debit)?red:muted));pdf.text(values[3],xs[3]+col[3]-1.2,y+3.8,{align:"right"});
    pdf.setTextColor(...(amount(line.credit)?green:muted));pdf.text(values[4],xs[4]+col[4]-1.2,y+3.8,{align:"right"});
    pdf.setTextColor(...navy);pdf.text(values[5],xs[5]+col[5]-1.2,y+3.8,{align:"right"});
    y+=rowH;
  });
  if(!rows.length){
    pdf.setFont("helvetica","italic");pdf.setFontSize(7);pdf.setTextColor(...muted);pdf.text("No posted transactions for the selected statement period.",margin+3,y+5);y+=10;
  }
  if(y+34>pageH-15){pdf.addPage();pageNo++;drawHeader();}
  pdf.setFillColor(245,247,251);pdf.setDrawColor(...rule);pdf.roundedRect(margin,y+3,contentW,14,1.5,1.5,"FD");
  pdf.setFont("helvetica","bold");pdf.setFontSize(6);pdf.setTextColor(...muted);pdf.text("CLOSING BALANCE DUE",margin+4,y+8);
  pdf.setFontSize(10);pdf.setTextColor(...navy);pdf.text((closing<0?"-":"")+"Rs. "+money(Math.abs(closing)),margin+4,y+14);
  pdf.setFont("helvetica","normal");pdf.setFontSize(6);pdf.setTextColor(...muted);pdf.text("Based on posted transactions in the selected ledger and period.",margin+contentW-4,y+11,{align:"right"});
  y+=24;
  pdf.setDrawColor(...rule);pdf.line(margin,y,margin+contentW,y);
  pdf.setFont("helvetica","bold");pdf.setFontSize(6);pdf.setTextColor(...purple);pdf.text("NOTES",margin,y+5);
  pdf.setFont("helvetica","normal");pdf.setFontSize(5.8);pdf.setTextColor(...muted);
  pdf.text("This statement is generated from the accounting records maintained by "+companyName+".",margin,y+9);
  pdf.text("Please contact the accounts department if you notice any discrepancy.",margin,y+13);
  pdf.setFont("helvetica","bold");pdf.setFontSize(6.5);pdf.setTextColor(...navy);pdf.text("For "+companyName.toUpperCase(),margin,y+21);
  pdf.setFont("helvetica","normal");pdf.setFontSize(6);pdf.setTextColor(...muted);pdf.text("Authorised Signatory",margin,y+26);
  const totalPages=pdf.getNumberOfPages();
  for(let p=1;p<=totalPages;p++){pdf.setPage(p);pdf.setFont("helvetica","normal");pdf.setFontSize(5.5);pdf.setTextColor(...muted);pdf.text("Page "+p+" of "+totalPages,pageW-margin,pageH-7,{align:"right"});}
  const safeName=accountTitle.replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,"");
  pdf.save("Customer_Statement_"+safeName+"_"+fromDate+"_to_"+toDate+".pdf");
  return { rowCount: rows.length, opening, debitTotal, creditTotal, closing };
}
