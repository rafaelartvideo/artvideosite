import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle } from "lucide-react";
export const PbxSettingsPreparation = createContext<((loading:boolean)=>void)|null>(null);
export function usePbxSettingsPreparation(loading:boolean) {
  const report=useContext(PbxSettingsPreparation);
  useLayoutEffect(()=>{report?.(loading);},[report,loading]);
  return Boolean(report);
}
export function PbxSettingsSpinner() {
  return <div role="status" aria-label="Carregando" className="flex min-h-24 items-center justify-center"><LoaderCircle size={22} className="animate-spin text-primary"/></div>;
}

// AdminDialog owns the fixed footer. Form actions are rendered into its slot,
// retaining the form's React context and handlers. Standalone pages stay inline.
export const PbxSettingsFooterContext=createContext<{target:HTMLDivElement|null;register:(delta:number)=>void}|null>(null);
export function PbxSettingsFooter({children}:{children:ReactNode}){
 const context=useContext(PbxSettingsFooterContext);
 const register=context?.register;
 useLayoutEffect(()=>{if(!register)return;register(1);return()=>register(-1);},[register]);
 const actions=<div className="flex flex-wrap items-center justify-end gap-2">{children}</div>;
 return context?(context.target?createPortal(actions,context.target):null):<div className="border-t border-border pt-4">{actions}</div>;
}

// The setup dialog owns navigation; an open editor must be saved or cancelled
// before its component is unmounted. Independent nested editors register locks.
export const PbxWizardNavigation = createContext<((delta:number)=>void)|null>(null);
export function usePbxWizardNavigationLock(blocked:boolean) {
 const register=useContext(PbxWizardNavigation);
 useLayoutEffect(()=>{if(!register||!blocked)return;register(1);return()=>register(-1);},[register,blocked]);
 return Boolean(register);
}

// Settings modal puts form controls next to the title. In the wizard and
// standalone pages the editor renders them in its own section header.
export const PbxSettingsHeaderContext=createContext<HTMLDivElement|null>(null);
export function PbxSettingsHeaderAction({children}:{children:ReactNode}){
 const target=useContext(PbxSettingsHeaderContext);
 return target?createPortal(children,target):children;
}
