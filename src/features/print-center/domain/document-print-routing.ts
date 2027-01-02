import {isDocumentPrinter,isReceiptPrinter,isVirtualPrinter,receiptPaperWidth,serverOnline,type SharedPrinterServer,type LocalPrintStation} from "./printer-preference";

export type DocumentPrintKind="a4"|"receipt";
export function compatibleDocumentPrinter(server:SharedPrinterServer,printer:string,kind:DocumentPrintKind):boolean{
 if(!server.printers.includes(printer)||isVirtualPrinter(printer)||server.default_label_printer===printer)return false;
 return kind==="a4"?isDocumentPrinter(server,printer)&&!isReceiptPrinter(server,printer):receiptPaperWidth(server,printer)!==null&&!isDocumentPrinter(server,printer);
}

/** Never infer a station from company-wide printers or from the Windows default. */
export function chooseDocumentDestination(servers:SharedPrinterServer[],local:LocalPrintStation|null,bound:string|null,kind:DocumentPrintKind){
 const stationId=local?.serverId||bound;
 if(!stationId)throw Error("Identifique ou vincule este computador na Central de impressão.");
 const server=servers.find(s=>s.id===stationId);
 if(!server||!serverOnline(server))throw Error("A estação de impressão está offline ou indisponível.");
 const configured=kind==="a4"?server.default_document_printer:server.default_receipt_printer;
 const candidates=server.printers.filter(p=>compatibleDocumentPrinter(server,p,kind));
 const printer=configured?(candidates.includes(configured)?configured:null):candidates.length===1?candidates[0]:null;
 if(!printer)throw Error(kind==="a4"?"Defina uma impressora padrão de documentos A4 nesta estação.":"Defina uma impressora de cupons de 58 ou 80 mm nesta estação.");
 return {server,printer,width:kind==="a4"?210:receiptPaperWidth(server,printer)!};
}

export const MAX_DOCUMENT_PAGES=30;
export const MAX_DOCUMENT_PAYLOAD=2*1024*1024;
export function validDocumentPayload(pages:string[]){
 return pages.length>=1&&pages.length<=MAX_DOCUMENT_PAGES&&JSON.stringify(pages).length<=MAX_DOCUMENT_PAYLOAD;
}
