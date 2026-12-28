import { Bot } from "lucide-react";

/**
 * Marca do Uni, usada em cabeçalhos, toolbar, menus e configurações.
 * O robô é a marca visual do assistente no CRM.
 */
export function UniMark({size=16,className=""}:{size?:number;className?:string}){
 return <Bot size={size} aria-hidden="true" data-uni-mark className={className}/>;
}
