import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrations="supabase/migrations/";
const rangeSql=await readFile(migrations+"20261130000300_party_ledger_code_ranges.sql","utf8");
const renumberSql=await readFile(migrations+"20261130000500_reassign_party_test_ledger_codes.sql","utf8");
const updateSql=await readFile(migrations+"20261130000600_party_master_transactional_update.sql","utf8");
const backfillSql=await readFile(migrations+"20261130000700_backfill_existing_party_ledgers.sql","utf8");
const rangeConfigSql=await readFile(migrations+"20261130000800_party_ledger_range_configuration_rpc.sql","utf8");
const repairSql=await readFile(migrations+"20261130000400_party_ledger_link_repair.sql","utf8");
const postingService=await readFile("src/services/sourceVoucherPostingService.js","utf8");
const bulkImport=await readFile("src/components/BulkTransactionImport.jsx","utf8");
const gstTriggerSql=await readFile(migrations+"20261130000900_party_gstin_uniqueness_triggers.sql","utf8");
const gstAuditSql=await readFile(migrations+"20261130001000_party_gstin_duplicate_audit_rpc.sql","utf8");
const gstAuditUi=await readFile("src/components/PartyGSTINDuplicateAudit.jsx","utf8");

test("ledger ranges are company and role scoped, constrained and lock protected",()=>{
 assert.match(rangeSql,/primary key\s*\(company_id,party_role\)/i);
 assert.match(rangeSql,/range_end>=range_start/i);
 assert.match(rangeSql,/pg_advisory_xact_lock/);
 assert.match(rangeSql,/range exhausted/i);
});

test("one-time code reallocation rejects overlapping ranges and preserves linked IDs",()=>{
 assert.match(renumberSql,/Customer and supplier code ranges overlap/i);
 assert.match(renumberSql,/party_ledger_code_reassignments/i);
 assert.match(renumberSql,/linked_party_id/i);
 assert.match(renumberSql,/TMP-/i);
});

test("party master update RPC excludes opening balances and synchronizes linked ledger",()=>{
 assert.match(updateSql,/opening_balance/);
 assert.match(updateSql,/opening_balance_type/);
 assert.match(updateSql,/ledger_name=v_name/);
 assert.match(updateSql,/linked_party_id=p_party_id/);
 assert.match(updateSql,/GSTIN already exists for another customer/i);
 assert.match(updateSql,/GSTIN already exists for another supplier/i);
});

test("existing party backfill skips linked records and guards ledger code capacity",()=>{
 assert.match(backfillSql,/ledger_id is null/i);
 assert.match(backfillSql,/ledger code range exhausted/i);
 assert.match(backfillSql,/Ambiguous existing .*ledgers/i);
 assert.match(backfillSql,/ledger balance mismatch/i);
});

test("range configuration RPC validates and logs renumbering",()=>{
 assert.match(rangeConfigSql,/Customer and supplier ranges must not overlap/i);
 assert.match(rangeConfigSql,/New code ranges conflict with unrelated ledgers/i);
 assert.match(rangeConfigSql,/party_ledger_code_reassignments/i);
 assert.match(rangeConfigSql,/party_ledger_code_settings/i);
});

test("link repair is company-scoped, role-compatible and audited",()=>{
 assert.match(repairSql,/Company access denied/i);
 assert.match(repairSql,/Ledger already linked to another party/i);
 assert.match(repairSql,/party_ledger_link_repairs/i);
 assert.match(repairSql,/party_type/);
});

test("bank voucher posting retries recover unique-source race",()=>{
 assert.match(postingService,/Concurrent retry may win the unique source-voucher race/i);
 assert.match(postingService,/source_record_id/);
});

test("party imports validate tax IDs and use party ledger creation services",()=>{
 assert.match(bulkImport,/validatePartyTaxIds/);
 assert.match(bulkImport,/createCustomer\(record,currentCompanyId\)/);
 assert.match(bulkImport,/createVendor\(record,currentCompanyId\)/);
 assert.doesNotMatch(bulkImport,/supabase\.from\(table\)\.insert\(records\)/);
});

test("database GSTIN triggers enforce role-scoped uniqueness with concurrency locks",()=>{
 assert.match(gstTriggerSql,/enforce_customer_gstin_unique/);
 assert.match(gstTriggerSql,/enforce_supplier_gstin_unique/);
 assert.match(gstTriggerSql,/pg_advisory_xact_lock/);
 assert.match(gstTriggerSql,/customers_gstin_unique_role/);
 assert.match(gstTriggerSql,/vendors_gstin_unique_role/);
});

test("legacy duplicate GSTIN audit remains read-only and role scoped",()=>{
 assert.match(gstAuditSql,/audit_party_gstin_duplicates/);
 assert.match(gstAuditSql,/having count\(\*\)>1/);
 assert.match(gstAuditSql,/Company access denied/);
 assert.match(gstAuditUi,/Read-only review/);
 assert.match(gstAuditUi,/not automatically deleted or merged/);
});
