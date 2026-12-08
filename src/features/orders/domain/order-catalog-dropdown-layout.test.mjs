import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const section = readFileSync("src/features/orders/presentation/OrderProductsServicesSection.tsx", "utf8");
const results = readFileSync("src/features/orders/presentation/OrderCommercialControls.tsx", "utf8");

test("listas de catálogo ficam sobrepostas às seções e têm rolagem própria", () => {
  assert.match(results, /absolute inset-x-0 top-\[calc\(100%\+4px\)\]/);
  assert.match(section, /!overflow-visible/);
  assert.match(results, /fourRows \? "max-h-\[224px\]"/);
  assert.match(results, /fourRows \? "h-14 items-center py-2"/);
  assert.match(section, /open=\{serviceSearchOpen && !selectedService\}\s+fourRows/);
});
test("busca de serviço mostra spinner padrão em vez da mensagem Buscando", () => {
  assert.match(section, /serviceSearchOpen && !selectedService && serviceSearching && <span/);
  assert.match(section, /right-3 top-1\/2 -translate-y-1\/2 text-primary/);
  assert.match(results, /if \(!open \|\| loading\) return null/);
  assert.doesNotMatch(results, /Carregando resultados/);
  assert.doesNotMatch(section, />Buscando\.\.\.<\/div>/);
  assert.match(section, /setServiceSearching\(true\)/);
});
test("quantidade, preço e Adicionar alinham sem hint dentro da linha", () => {
  assert.match(section, /grid-cols-\[84px_minmax\(0,1fr\)_auto\] items-end/);
  assert.match(section, /className="h-\[42px\] self-end px-2 sm:px-3"/);
  assert.match(section, /\{selectedService && <p className="text-\[10px\]/);
});
