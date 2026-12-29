// Amostras com o formato observado no provedor, sem dados reais. Somente para testes.
const field=(name,type,step,extra={})=>({name,label:name,type,step,required:true,...extra});
export function guidedRaw({environment=1,expected_version=3,fields={}}={}){
  return {
    preparation_mode:"aracaju_guided",environment,expected_version,fiscal_admin:true,today:"2026-12-29",
    definition:{version:"aracaju-guided-1",steps:[{title:"Empresa",intro:"a"},{title:"Numeração",intro:"b"}],fields:[
      field("regime","select",0,{options:{"1":"Normal","3":"Simples"}}),
      field("sn_apportionment","select",0,{options:{"1":"No Simples"},when:{regime:["3"]}}),
      field("personal_consumption","select",0,{options:["Não","Sim"]}),
      field("service_code","catalog",0,{pattern:"^\\d{6}$",maxLength:6}),
      field("iss_rate","rate",0),
      field("series","text",1,{pattern:"^\\d{1,5}$"}),
      field("next_number","text",1,{pattern:"^[1-9]\\d{0,14}$"}),
      field("valid_from","date",1),
      field("valid_until","date",1),
      field("municipal_habilitation_declared","checkbox",1),
      field("operation_confirmed","checkbox",1),
      field("fiscal_confirmed","checkbox",1),
      field("numbering_confirmed","checkbox",1),
    ]},
    fields:{regime:"1",personal_consumption:"0",service_code:"140201",iss_rate:"5.0000",series:"53",next_number:"10",valid_from:"2026-10-21",valid_until:"2027-10-21",municipal_habilitation_declared:false,operation_confirmed:false,fiscal_confirmed:false,numbering_confirmed:false,...fields},
  };
}
export function productRaw({environment=1,version=13,fields={}}={}){
  return {
    version,environment,saved:true,company:{cnpj:"12345678000199"},
    expanded:{version:"domestic-20261125",cfops:{sale:{"5102":"Venda de mercadoria","6102":"Venda interestadual"},remessa:{"5949":"Outra saída"},entry:{"1102":"Compra"}}},
    fields:{ie:"123456789",crt:"3",series:"1",next_number:"1333",operation_kind:"sale",cfop:"5102",nature:"VENDA",recipient_kind:"9",final_consumer:"1",payment_policy:"paid",product_name:"Produto",product_code:"P1",ncm:"85299020",unit:"UN",cest:"",origin:"0",benefit_code:"",icms_code:"00",icms_base_percent:"100",icms_rate:"19",fcp_rate:"0",pis:"01",pis_rate:"0.65",cofins:"01",cofins_rate:"3",ipi_code:"53",ibs_class:"000001",ibs_uf_rate:"0.1",ibs_mun_rate:"0",cbs_rate:"0.9",responsible:"Contador",evidence:"Orientação de teste",valid_until:"2027-10-21",...fields},
  };
}
