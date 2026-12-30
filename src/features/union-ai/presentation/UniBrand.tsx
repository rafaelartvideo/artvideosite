import { Bot } from "lucide-react";

/**
 * Marca do Uni, usada em cabeçalhos, toolbar, menus, licenças e no lugar do mascote quando ele não aparece.
 * É o único ponto a trocar quando o arquivo definitivo da nova logo chegar: nenhuma tela importa o ícone direto.
 */
export function UniMark({size=16,className=""}:{size?:number;className?:string}){
 return <Bot size={size} aria-hidden="true" data-uni-mark className={className}/>;
}
