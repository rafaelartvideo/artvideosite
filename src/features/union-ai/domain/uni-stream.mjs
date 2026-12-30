// Leitura incremental dos eventos (SSE) enviados pela função do Uni.
export function createEventParser(onEvent){
 let buffer="";
 return chunk=>{
  buffer+=chunk;
  for(let end=buffer.indexOf("\n\n");end>=0;end=buffer.indexOf("\n\n")){
   const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
   let event="message",data="";
   for(const line of block.split("\n")){
    if(line.startsWith("event:"))event=line.slice(6).trim();
    else if(line.startsWith("data:"))data+=line.slice(5).trim();
   }
   if(!data)continue;
   let value;
   try{value=JSON.parse(data);}catch{continue;}
   onEvent(event,value);
  }
 };
}
