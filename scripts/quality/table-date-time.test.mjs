import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { transformWithEsbuild } from "vite";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("Tabelas exibem a data acima do horário, com às e sem vírgula", async () => {
  const path = "src/shared/ui/primitives/table-date-time.tsx";
  const { code } = await transformWithEsbuild(readFileSync(path, "utf8"), path, {
    loader: "tsx", jsx: "automatic", format: "cjs",
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(createRequire(import.meta.url), module, module.exports);
  const render = value => renderToStaticMarkup(React.createElement(module.exports.TableDateTime, { value }));
  for (const value of ["18/12/2026, 16:43", "18/12/2026 às 16:43", "18/12/2026,16:43"]) {
    assert.match(render(value), /<span>18\/12\/2026<\/span>\s*<span>às 16:43<\/span>/);
  }
  assert.match(render("18/12/26 16:43:20"), /<span>às 16:43:20<\/span>/);
  for (const value of ["—", "18/12/2026", "R$ 25,00"]) assert.equal(render(value), value);
});
