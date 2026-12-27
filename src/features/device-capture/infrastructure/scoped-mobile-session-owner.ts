import { useEffect, useMemo } from "react";

export function createScopedMobileSessionOwner<T extends {id:string}>(close: (id:string) => Promise<unknown>) {
  const sessionRef = {current:null as T|null};
  const listeners = new Set<() => void>();
  return {
    sessionRef,
    creating:false,
    disposed:false,
    subscribe: (listener:()=>void) => {listeners.add(listener);return ()=>{listeners.delete(listener);};},
    getSession: () => sessionRef.current,
    setSession: (next:T|null) => {sessionRef.current=next;listeners.forEach(listener=>listener());},
    dispose() {
      this.disposed=true;
      const session=sessionRef.current;
      this.setSession(null);
      if(session) void close(session.id).catch(()=>undefined);
    },
  };
}
export type ScopedMobileSessionOwner<T extends {id:string}> = ReturnType<typeof createScopedMobileSessionOwner<T>>;

// The scope key belongs to the actual workflow (not the temporary dialog body).
export function useScopedMobileSessionOwner<T extends {id:string}>(scopeKey:string,close:(id:string)=>Promise<unknown>) {
  const owner=useMemo(()=>createScopedMobileSessionOwner<T>(close),[scopeKey,close]);
  useEffect(()=>{
    owner.disposed=false;
    return ()=>owner.dispose();
  },[owner]);
  return owner;
}
