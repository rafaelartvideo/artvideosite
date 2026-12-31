import { useQuery } from "@tanstack/react-query";
import { healthMap } from "../domain/health-format";
import { getStationHealth } from "../infrastructure/screens.gateway";

/** Saúde dos serviços por computador, compartilhada entre as abas. */
export function useStationHealth(organizationId: string) {
  const query = useQuery({ queryKey: ["workstations", organizationId, "health"], queryFn: () => getStationHealth(organizationId), refetchInterval: 15_000, staleTime: 8_000 });
  return { byStation: healthMap(query.data?.stations), isError: query.isError };
}
