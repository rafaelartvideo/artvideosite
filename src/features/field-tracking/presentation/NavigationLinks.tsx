import { googleNavigationUrl, wazeNavigationUrl } from "../domain/navigation-links.mjs";
import type { RoutePoint } from "../infrastructure/logistics-routes.repository";
export function NavigationLinks({destination}:{destination:string|RoutePoint}) {
  const cls="inline-flex items-center justify-center rounded-lg border border-border px-3 py-2 text-xs font-medium hover:bg-muted";
  return <div className="flex flex-wrap items-center gap-2">
    <a className={cls} href={googleNavigationUrl(destination)} target="_blank" rel="noopener noreferrer">Google Maps</a>
    <a className={cls} href={wazeNavigationUrl(destination)} target="_blank" rel="noopener noreferrer">Waze</a>
    <span className="text-xs text-muted-foreground">Confirme o destino no navegador.</span>
  </div>;
}
