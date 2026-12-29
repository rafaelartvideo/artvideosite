import type { RoutePoint } from "../infrastructure/logistics-routes.repository";
import { applySequenceRules, optimizationWindow } from "../domain/route-optimization.mjs";
import { optimizeHeiGIT } from "./useHeiGITRouting";

export type OptimizableStop = {
  id: string; point: RoutePoint; address: string; kind: string; priority?: number; dependsKey?: string;
  serviceMinutes: number; window_start?: string | null; window_end?: string | null;
};
export type OptimizationRequest = { origin: RoutePoint; stops: OptimizableStop[]; departure: string; returnToOrigin: boolean; destination?: RoutePoint };

/** Um provedor só devolve a ordem sugerida (índices). Trocar de provedor não muda as telas. */
export type RouteOptimizer = { id: string; maxStops: number; order: (org: string, request: OptimizationRequest) => Promise<number[]> };

export const vroomOptimizer: RouteOptimizer = {
  id: "openrouteservice-vroom",
  maxStops: 30,
  order: async (org, request) => (await optimizeHeiGIT(org, request.origin,
    request.stops.map(stop => ({ point: stop.point, serviceMinutes: Math.min(180, Math.max(1, stop.serviceMinutes || 15)), ...optimizationWindow(stop, request.departure) })),
    request.departure, request.returnToOrigin, request.destination)).order,
};

/** Ordem sugerida pelo provedor mais as regras de prioridade, mesmo endereço e coleta antes da entrega. */
export async function optimizeSequence(org: string, request: OptimizationRequest, provider: RouteOptimizer = vroomOptimizer) {
  if (request.stops.length > provider.maxStops) throw new Error(`A otimização aceita até ${provider.maxStops} paradas por vez.`);
  const order = await provider.order(org, request);
  const ruled = applySequenceRules(order.map(index => ({ ...request.stops[index], latitude: request.stops[index].point.latitude, longitude: request.stops[index].point.longitude })));
  return { ids: ruled.stops.map((stop: { id: string }) => stop.id) as string[], notes: ruled.notes as string[] };
}
