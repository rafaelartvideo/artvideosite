import { UNI_STATE_LABELS } from "../domain/uni-chat-view.mjs";

export type UniState=keyof typeof UNI_STATE_LABELS;
/** Estado real do assistente: bolinha com a cor do estado e o nome dele. */
export function UniStatus({state,label,className=""}:{state:UniState;label?:string;className?:string}){
 return <span role="status" className={`inline-flex min-w-0 items-center gap-1.5 ${className}`}>
  <span aria-hidden="true" className="uni-status-dot" data-state={state}/>
  <span className="truncate">{label||UNI_STATE_LABELS[state]}</span>
 </span>;
}
