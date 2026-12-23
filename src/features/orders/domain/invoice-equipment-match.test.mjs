import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transformWithEsbuild } from "vite";

const compiled = await transformWithEsbuild(readFileSync("src/features/orders/domain/invoice-equipment-match.ts", "utf8"), "invoice-equipment-match.ts", { loader: "ts", format: "esm" });
const { suggestEquipmentFromProduct, preselectProductIndex, normalizeText } = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString("base64")}`);

const catalog = {
  types: [{ id: "t-tv", name: "Smart TV" }, { id: "t-cel", name: "Celular" }],
  brands: [
    { id: "b-sam-tv", name: "Samsung", equipment_type_id: "t-tv" },
    { id: "b-sam-cel", name: "Samsung", equipment_type_id: "t-cel" },
    { id: "b-lg-tv", name: "LG", equipment_type_id: "t-tv" },
    { id: "b-moto", name: "Motorola", equipment_type_id: "t-cel" },
  ],
  models: [
    { id: "m-1", name: "UN55AU7700", equipment_brand_id: "b-sam-tv" },
    { id: "m-2", name: "55UQ8050", equipment_brand_id: "b-lg-tv" },
  ],
};
const fields = [
  { id: "f-serie", label: "Número de série", field_key: "numero_serie" },
  { id: "f-cod", label: "Código do produto", field_key: "codigo_produto" },
  { id: "f-ean", label: "Código de barras (EAN)", field_key: "ean" },
  { id: "f-volt", label: "Voltagem", field_key: "voltagem" },
];

test("tudo cadastrado: seleciona equipamento, marca e modelo existentes", () => {
  const result = suggestEquipmentFromProduct({ code: "A100", ean: "7891234567895", description: "SMART TV 55 POLEGADAS SAMSUNG UN55AU7700 BIVOLT", quantity: 1 }, catalog, fields);
  assert.deepEqual([result.type.id, result.brand.id, result.model.id], ["t-tv", "b-sam-tv", "m-1"]);
  assert.equal(result.type.confidence, "exact");
  assert.equal(result.technicalValues["f-cod"], "A100");
  assert.equal(result.technicalValues["f-ean"], "7891234567895");
  assert.equal(result.technicalValues["f-volt"], "Bivolt");
  assert.equal(result.technicalValues["f-serie"], undefined, "série nunca é preenchida por código do produto");
  assert.equal(result.serial, null);
});

test("modelo escrito sem separadores ainda casa com o cadastro", () => {
  const result = suggestEquipmentFromProduct({ description: "TV LG 55 UQ 8050 4K" }, catalog, []);
  assert.equal(result.brand.id, "b-lg-tv");
  assert.equal(result.model.id, "m-2");
});

test("modelo ausente do cadastro vira sugestão curta, nunca a descrição comercial inteira", () => {
  const result = suggestEquipmentFromProduct({ description: "SMART TV 65 POLEGADAS SAMSUNG QN65Q60C CRYSTAL 4K" }, catalog, []);
  assert.equal(result.brand.id, "b-sam-tv");
  assert.equal(result.model.id, null);
  assert.equal(result.model.name, "QN65Q60C");
  assert.equal(result.model.confidence, "likely");
  assert.ok(result.model.name.length < 20);
});

test("marca desconhecida do cadastro só é sugerida se for marca conhecida; senão fica pendente", () => {
  const known = suggestEquipmentFromProduct({ description: "NOTEBOOK ACER ASPIRE A515-57" }, catalog, []);
  assert.equal(known.type.id, null);
  assert.equal(known.type.name, "Notebook");
  assert.equal(known.brand.id, null);
  assert.equal(known.brand.name, "Acer");
  assert.equal(known.model.name, "A515-57");
  const unknown = suggestEquipmentFromProduct({ description: "SMART TV 50 POLEGADAS ZORRO ZR50X1" }, catalog, []);
  assert.equal(unknown.brand, null, "não inventa marca");
  assert.equal(unknown.type.id, "t-tv");
});

test("sem categoria nem marca: nada é sugerido", () => {
  const result = suggestEquipmentFromProduct({ description: "CABO HDMI 2M" }, catalog, []);
  assert.equal(result.type, null);
  assert.equal(result.brand, null);
  assert.equal(result.relevant, false);
});

test("número de série só é confiável quando explícito e o item é unitário", () => {
  const explicit = suggestEquipmentFromProduct({ description: "CELULAR MOTOROLA G54", additionalInfo: "N/S: ABC123456789", quantity: 1 }, catalog, []);
  assert.deepEqual(explicit.serial, { value: "ABC123456789", confident: true });
  const lot = suggestEquipmentFromProduct({ description: "CELULAR MOTOROLA G54", additionalInfo: "N/S: ABC123456789", quantity: 3 }, catalog, []);
  assert.equal(lot.serial.confident, false);
  const two = suggestEquipmentFromProduct({ description: "CELULAR", additionalInfo: "N/S: AAAA1111 e S/N: BBBB2222" }, catalog, []);
  assert.equal(two.serial, null, "duas séries distintas: ambíguo");
  const none = suggestEquipmentFromProduct({ description: "CELULAR MOTOROLA", additionalInfo: "Garantia 12 meses" }, catalog, []);
  assert.equal(none.serial, null);
});

test("marca presente em mais de um tipo, sem tipo identificável, não escolhe tipo por chute", () => {
  const result = suggestEquipmentFromProduct({ description: "PRODUTO SAMSUNG GALAXY SM-A546" }, catalog, []);
  assert.equal(result.type, null);
  assert.equal(result.brand?.id ?? null, null);
});

test("pré-seleção: único relevante vem marcado; vários ou nenhum obrigam a escolha", () => {
  const products = [
    { index: 0, description: "SMART TV 55 POLEGADAS SAMSUNG UN55AU7700", totalValue: 2599 },
    { index: 1, description: "SUPORTE PAREDE", totalValue: 89 },
  ];
  assert.equal(preselectProductIndex(products, catalog), 0);
  assert.equal(preselectProductIndex([products[1]], catalog), 1, "item único é sempre o selecionado");
  const two = [products[0], { index: 2, description: "CELULAR MOTOROLA G54", totalValue: 1200 }];
  assert.equal(preselectProductIndex(two, catalog), null);
  assert.equal(preselectProductIndex([products[1], { index: 3, description: "CABO", totalValue: 5 }], catalog), null);
});

test("normalizeText remove acentos e pontuação", () => {
  assert.equal(normalizeText("Câmera Digital-X 4K!"), "CAMERA DIGITAL X 4K");
});
