// Dados estruturados que a tela desenha como tabela. Só o que a própria ferramenta já leu com o acesso do usuário.
export type UniCard={
 title:string;subtitle?:string;
 stats?:{label:string;value:string;tone?:"danger"}[];
 columns:string[];
 /** href abre o registro no CRM; pick é a mensagem enviada ao escolher a linha numa dúvida. */
 rows:{cells:string[];href?:string;pick?:string}[];
 link?:{label:string;href:string};
 note?:string;
};
export const CARD_ROWS=10;
