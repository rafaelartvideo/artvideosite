/** Single-sheet raster geometry in source pixels, using the PDF worker's own
 * page ratio. A one-pixel safety margin avoids rounding into a second page. */
export function warrantyA4CanvasFit(width:number,height:number,ratio:number) {
  if(!Number.isFinite(width)||!Number.isFinite(height)||!Number.isFinite(ratio)||width<=0||height<=0||ratio<=0)return null;
  const sheetHeight=Math.floor(width*ratio)-1;
  if(sheetHeight<1)return null;
  const scale=Math.min(1,sheetHeight/height);
  // Exceptionally long documents paginate instead of making the legal text tiny.
  if(scale<0.87)return null;
  const drawWidth=Math.min(width,Math.floor(width*scale));
  const drawHeight=Math.min(sheetHeight,Math.floor(height*scale));
  return {height:sheetHeight,drawWidth,drawHeight,x:Math.floor((width-drawWidth)/2)};
}
