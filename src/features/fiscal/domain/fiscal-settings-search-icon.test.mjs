import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

for (const name of ["FiscalTenantSettings.tsx", "FiscalTaxGroupsPanel.tsx"]) {
  test(`${name}: search button has its Lucide icon imported`, () => {
    const source = readFileSync(new URL(`../presentation/${name}`, import.meta.url), "utf8");
    assert.match(source, /<Search\b/, "the search button uses the Search icon");
    const imports = [...source.matchAll(/import\s*\{([^}]+)\}\s*from\s*["']lucide-react["']/g)];
    assert.ok(imports.some(([, names]) => names.split(",").some(name => name.trim() === "Search")),
      "Search must be imported from lucide-react before rendering");
  });
}
