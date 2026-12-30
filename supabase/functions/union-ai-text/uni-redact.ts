// Minimiza dados pessoais antes de qualquer envio ao provedor.
export const redact=(value:unknown,max:number)=>String(value??"").slice(0,max)
 .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,"[email]")
 .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g,"[documento]")
 .replace(/\b\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}\b/g,"[documento]")
 .replace(/\b(?:\+?55\s*)?\(?\d{2}\)?[\s.-]*9?\d{4}[\s.-]*\d{4}\b/g,"[telefone]");
