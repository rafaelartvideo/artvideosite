import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_ORDER_TABLE_COLUMNS, normalizeOrderTableColumns, visibleOrderTableColumns, toggleOrderTableColumn } from "./order-table-columns.mjs";
test("company preferences retain default columns and stable order", ()=>{
  assert.equal(DEFAULT_ORDER_TABLE_COLUMNS.length,9);
  assert.deepEqual(normalizeOrderTableColumns(null),DEFAULT_ORDER_TABLE_COLUMNS);
  assert.deepEqual(normalizeOrderTableColumns(["actions","os","os","unknown"]),["os","actions"]);
  assert.deepEqual(toggleOrderTableColumn(["os"],"os",false),["os"]);
  assert.deepEqual(toggleOrderTableColumn(["os","customer"],"os",false),["customer"]);
  assert.deepEqual(toggleOrderTableColumn(["customer"],"os",true),["os","customer"]);
});
test("preferences cannot grant access to forbidden columns", ()=>{
  assert.deepEqual(visibleOrderTableColumns(["os","customer","created_at","actions"],p=>p==="orders.table.os"),["os","created_at"]);
  assert.deepEqual(visibleOrderTableColumns(["customer"],()=>false),["created_at"]);
  assert.deepEqual(visibleOrderTableColumns(["actions","os"],()=>true),["os","actions"]);
});
test("settings and both table layouts use the same visibility preferences",()=>{
 const table=readFileSync(new URL("../presentation/OrdersTable.tsx",import.meta.url),"utf8");
 const settings=readFileSync(new URL("../presentation/OrderSettingsDialog.tsx",import.meta.url),"utf8");
 const workspace=readFileSync(new URL("../presentation/OrdersListWorkspace.tsx",import.meta.url),"utf8");
 for(const id of DEFAULT_ORDER_TABLE_COLUMNS)assert.ok(table.includes('showColumn("'+id+'")'),id);
 assert.match(table,/visibleOrderTableColumns\(visibleColumns, hasPermission\)/);
 assert.match(settings,/if \(columnsDirty\) await onSaveColumns\(columnDraft\)/);
 assert.match(workspace,/visibleColumns=\{sharedView \? undefined : tableColumns.columns\}/);
});
