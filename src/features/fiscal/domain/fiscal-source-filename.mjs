/** Use the CRM origin number, not the official fiscal number, for linked PDFs. */
export function fiscalSourcePdfFilename(sourceNumber,fallback="Nota fiscal.pdf"){
  const number=String(sourceNumber??"").trim().replace(/[^\p{L}\p{N}._-]/gu,"").slice(0,100);
  return number ? "Nota fiscal - "+number+".pdf" : fallback;
}
