import { Sparkles } from "lucide-react";

/**
 * Marca do Uni, usada em cabeçalhos, toolbar, menus e configurações.
 * PENDENTE: o arquivo da logo aprovada ainda não está no projeto. Ao recebê-lo, a troca é só aqui.
 */
export function UniMark({size=16,className=""}:{size?:number;className?:string}){
 return <Sparkles size={size} aria-hidden="true" data-uni-mark className={className}/>;
}
