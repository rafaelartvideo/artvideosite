import test from "node:test";
import assert from "node:assert/strict";
import {
  copyComputedStyle,
  containPhotoGeometry,
  freezeContainedPrintImages,
  freezeRasterOptions,
  html2pdfMarginOrder,
  signatureSlotFromGeometry,
} from "./order-print-freeze-style.mjs";

test("copies computed layout and page-break styles before html2pdf cloning", () => {
  const names = ["display", "grid-template-columns", "width", "height", "break-inside"];
  const values = {
    display: "grid",
    "grid-template-columns": "420px 180px",
    width: "600px",
    height: "64px",
    "break-inside": "avoid",
  };
  const source = {
    length: names.length,
    item(index) { return names[index] || ""; },
    getPropertyValue(name) { return values[name] || ""; },
    getPropertyPriority() { return ""; },
  };
  const applied = [];
  const target = {
    setProperty(name, value, priority) { applied.push([name, value, priority]); },
  };

  copyComputedStyle(source, target);

  assert.deepEqual(applied, names.map(name => [name, values[name], ""]));
});

test("skips theme variables and unsupported modern color functions during PDF capture", () => {
  const names = ["--foreground", "color", "background-color", "display"];
  const values = {
    "--foreground": "oklch(0.2 0 0)",
    color: "oklch(0.2 0 0)",
    "background-color": "rgb(255, 255, 255)",
    display: "block",
  };
  const source = {
    length: names.length,
    item(index) { return names[index] || ""; },
    getPropertyValue(name) { return values[name] || ""; },
    getPropertyPriority() { return ""; },
  };
  const applied = [];
  const target = {
    setProperty(name, value, priority) { applied.push([name, value, priority]); },
  };

  copyComputedStyle(source, target);

  assert.deepEqual(applied, [
    ["background-color", "rgb(255, 255, 255)", ""],
    ["display", "block", ""],
  ]);
});

test("maps template top-right-bottom-left margins to html2pdf top-left-bottom-right", () => {
  assert.deepEqual(html2pdfMarginOrder([10, 12, 14, 16]), [10, 16, 14, 12]);
});

test("uses high-quality JPEG around 190 DPI while reducing PDF capture work", () => {
  const options = freezeRasterOptions();
  assert.equal(options.imageType, "jpeg");
  assert.ok(options.imageQuality >= 0.9);
  assert.equal(options.scale, 2);
});

test("reserves a visibly sized signature area above its line", () => {
  const slot = signatureSlotFromGeometry({
    lineLeftPx: 40,
    lineTopPx: 80,
    lineWidthPx: 300,
    signatureTopPx: 56,
    pxPerMm: 4,
    pageHeightPx: 1000,
    marginLeftMm: 10,
    marginTopMm: 10,
  });

  assert.equal(slot.page_index, 0);
  assert.ok(slot.height_mm >= 8);
  assert.equal(slot.x_mm, 22);
  assert.equal(slot.width_mm, 71);
});

test("PDF preserves portrait and landscape photo dimensions inside the same print frame", () => {
  assert.deepEqual(containPhotoGeometry(900, 1200, 320, 160), {width:120,height:160,left:100,top:0});
  assert.deepEqual(containPhotoGeometry(1600, 800, 320, 160), {width:320,height:160,left:0,top:0});
  const landscape=containPhotoGeometry(1200, 900, 320, 160);
  assert.ok(Math.abs(landscape.width/landscape.height-4/3)<1e-10);
  assert.ok(Math.abs(landscape.height-160)<1e-10);
  assert.equal(containPhotoGeometry(0, 1200, 320, 160), null);
});

test("PDF freezes the photo frame and applies explicit undistorted image dimensions", () => {
  const frame={style:{},appendChild(img){this.child=img;}};
  const parent={insertBefore(node,img){this.frame=node;this.original=img;}};
  const img={naturalWidth:900,naturalHeight:1200,style:{cssText:"width:322px;height:162px;border:1px solid"},parentNode:parent,getBoundingClientRect:()=>({width:322,height:162})};
  const doc={images:[img],createElement:()=>frame,defaultView:{getComputedStyle:()=>({objectFit:"contain",objectPosition:"50% 50%",borderLeftWidth:"1px",borderRightWidth:"1px",borderTopWidth:"1px",borderBottomWidth:"1px"})}};
  freezeContainedPrintImages(doc);
  assert.equal(parent.frame,frame);
  assert.equal(frame.child,img);
  assert.equal(frame.style.width,"322px");
  assert.equal(frame.style.height,"162px");
  assert.equal(img.style.width,"120px");
  assert.equal(img.style.height,"160px");
  assert.equal(img.style.left,"100px");
  assert.equal(img.style.top,"0px");
});
