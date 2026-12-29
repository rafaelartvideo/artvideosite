import { createContext, useContext } from "react";
import type { comandasRepository, ComandaBoard } from "../infrastructure/comandas.repository";
import type { useLaunchQueue } from "../application/useComandas";

export type ComandasContextValue = {
  organizationId: string;
  board: ComandaBoard;
  repository: ReturnType<typeof comandasRepository>;
  refresh: () => unknown;
  launches: ReturnType<typeof useLaunchQueue>;
  can: (permission: "view" | "scale" | "serve" | "exit" | "manage" | "receive") => boolean;
};

export const ComandasContext = createContext<ComandasContextValue | null>(null);

export function useComandas() {
  const value = useContext(ComandasContext);
  if (!value) throw new Error("Tela de comandas fora do ComandasApp.");
  return value;
}
