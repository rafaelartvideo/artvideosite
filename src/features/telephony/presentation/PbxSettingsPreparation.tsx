import { createContext, useContext, useLayoutEffect } from "react";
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
