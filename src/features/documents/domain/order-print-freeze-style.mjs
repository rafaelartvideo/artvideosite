function rounded(value) {
  return Number(Number(value).toFixed(3));
}

const UNSUPPORTED_CAPTURE_COLOR = /(?:^|[\s,(])(?:oklch|oklab|lab|lch|color|color-mix)\(/i;

export function copyComputedStyle(sourceStyle, targetStyle) {
  const length = Number(sourceStyle?.length) || 0;
  for (let index = 0; index < length; index += 1) {
    const name = sourceStyle.item(index);
    if (!name || name.startsWith("--")) continue;
    const value = sourceStyle.getPropertyValue(name);
    // html2canvas usado pelo html2pdf ainda falha ao interpretar funções de cor
    // modernas (ex.: oklch). O documento de impressão usa cores clássicas; essas
    // propriedades vêm do tema global e não devem contaminar a captura isolada.
    if (UNSUPPORTED_CAPTURE_COLOR.test(String(value || ""))) continue;
    targetStyle.setProperty(
      name,
      value,
      sourceStyle.getPropertyPriority(name),
    );
  }
}

export function html2pdfMarginOrder(margins) {
  const [top, right, bottom, left] = margins;
  return [top, left, bottom, right];
}

export function freezeRasterOptions() {
  return {
    imageType: "jpeg",
    imageQuality: 0.92,
    scale: 2,
  };
}

export function signatureSlotFromGeometry({
  lineLeftPx,
  lineTopPx,
  lineWidthPx,
  signatureTopPx,
  pxPerMm,
  pageHeightPx,
  marginLeftMm,
  marginTopMm,
}) {
  const mm = Number(pxPerMm);
  const pageHeight = Number(pageHeightPx);
  if (!Number.isFinite(mm) || mm <= 0 || !Number.isFinite(pageHeight) || pageHeight <= 0) {
    throw new Error("Geometria inválida para assinatura.");
  }

  const horizontalInsetPx = 2 * mm;
  const bottomInsetPx = 0.5 * mm;
  const desiredHeightPx = 9 * mm;
  const lineTop = Number(lineTopPx);
  const linePageIndex = Math.max(0, Math.floor(lineTop / pageHeight));
  const pageStartPx = linePageIndex * pageHeight;
  const desiredTopPx = lineTop - desiredHeightPx;
  const naturalTopPx = Number.isFinite(Number(signatureTopPx)) ? Number(signatureTopPx) : desiredTopPx;
  // Prefer a larger handwritten signature while never crossing the current page boundary.
  // The printed layout intentionally leaves whitespace above the signature line.
  const slotTopPx = Math.max(pageStartPx, Math.min(naturalTopPx, desiredTopPx));
  const slotBottomPx = Math.max(slotTopPx + mm, lineTop - bottomInsetPx);
  const localTopPx = slotTopPx - pageStartPx;

  return {
    page_index: linePageIndex,
    x_mm: rounded(Number(marginLeftMm) + (Number(lineLeftPx) + horizontalInsetPx) / mm),
    y_mm: rounded(Number(marginTopMm) + localTopPx / mm),
    width_mm: rounded(Math.max(1, (Number(lineWidthPx) - 2 * horizontalInsetPx) / mm)),
    height_mm: rounded(Math.max(1, (slotBottomPx - slotTopPx) / mm)),
  };
}

/** The print layout uses object-fit: contain. html2canvas does not implement it.
 * Calculate the same centered image rectangle without changing the photo frame.
 */
export function containPhotoGeometry(naturalWidth, naturalHeight, boxWidth, boxHeight) {
  if (![naturalWidth,naturalHeight,boxWidth,boxHeight].every(value => Number.isFinite(value) && value > 0)) return null;
  const scale = Math.min(boxWidth / naturalWidth, boxHeight / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  return { width, height, left: (boxWidth - width) / 2, top: (boxHeight - height) / 2 };
}

/** Freeze the existing rendered frame, but make the inner raster dimensions
 * explicit. Unlike a canvas re-encode, this keeps private-storage sources and
 * their CORS handling untouched. Never change the original print HTML.
 */
export function freezeContainedPrintImages(doc) {
  const view = doc.defaultView;
  if (!view) return;
  const px = value => Number.parseFloat(value) || 0;
  for (const image of Array.from(doc.images)) {
    const style = view.getComputedStyle(image);
    if (style.objectFit !== "contain") continue;
    // All contained photos in the print template use the default centered
    // position. The browser's natural dimensions already account for EXIF.
    if (style.objectPosition !== "50% 50%") continue;
    const rect = image.getBoundingClientRect();
    const paddingLeft = px(style.paddingLeft), paddingTop = px(style.paddingTop);
    const boxWidth = rect.width - px(style.borderLeftWidth) - px(style.borderRightWidth) - paddingLeft - px(style.paddingRight);
    const boxHeight = rect.height - px(style.borderTopWidth) - px(style.borderBottomWidth) - paddingTop - px(style.paddingBottom);
    const fit = containPhotoGeometry(image.naturalWidth, image.naturalHeight, boxWidth, boxHeight);
    if (!fit || !image.parentNode) continue;
    const frame = doc.createElement("div");
    // All computed styles were inlined before entry. Preserve the border,
    // background, outer size, margins, flex/grid role and page-break geometry.
    frame.style.cssText = image.style.cssText;
    Object.assign(frame.style, { position: "relative", boxSizing: "border-box", width: rect.width + "px", height: rect.height + "px", overflow: "hidden" });
    image.parentNode.insertBefore(frame, image);
    frame.appendChild(image);
    image.style.cssText = "";
    Object.assign(image.style, {
      position: "absolute", display: "block", boxSizing: "border-box",
      width: fit.width + "px", height: fit.height + "px",
      left: (paddingLeft + fit.left) + "px", top: (paddingTop + fit.top) + "px",
      maxWidth: "none", maxHeight: "none", margin: "0", padding: "0", border: "0",
      objectFit: "fill", transform: "none", background: "transparent",
    });
  }
}
