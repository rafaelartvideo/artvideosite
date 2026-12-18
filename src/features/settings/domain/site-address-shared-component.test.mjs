import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(path, "utf8");

test("endereço do site e da retirada usa o componente compartilhado, sem campos livres de UF e cidade", () => {
  for (const file of ["SiteContactFields.tsx", "SitePickupSettings.tsx"]) {
    const source = read("src/features/settings/presentation/" + file);
    assert.ok(source.includes('from "@/shared/ui/address/AddressFields"'), file);
    assert.ok(source.includes("<AddressFields"), file);
    assert.ok(!source.includes("fetchAddressByZipCode"), file + ": a consulta de CEP é do componente compartilhado");
    assert.ok(!/label="(UF|Estado|Cidade|Bairro)"/.test(source), file + ": sem campo local de UF, cidade ou bairro");
  }
  const pickup = read("src/features/settings/presentation/SitePickupSettings.tsx");
  assert.ok(pickup.includes('postal_code: next.zip_code.replace(/\\D/g, "").slice(0, 8)'), "o CEP continua gravado só com dígitos");
});
