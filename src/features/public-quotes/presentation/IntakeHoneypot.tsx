import { forwardRef } from "react";
import { PUBLIC_INTAKE_HONEYPOT } from "../domain/public-intake-guard.mjs";

/** Campo invisível para pessoas e leitores de tela; robôs que preenchem tudo são recusados. */
export const IntakeHoneypot = forwardRef<HTMLInputElement>(function IntakeHoneypot(_props, ref) {
  return <div aria-hidden="true" className="pointer-events-none absolute -left-[10000px] top-auto h-px w-px overflow-hidden">
    <label>Não preencha este campo<input ref={ref} type="text" name={PUBLIC_INTAKE_HONEYPOT} tabIndex={-1} autoComplete="off" defaultValue=""/></label>
  </div>;
});
