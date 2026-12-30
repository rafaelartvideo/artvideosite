import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { comandasRepository } from "../infrastructure/comandas.repository";
import { isNetworkError, nextToSend, parseQueue, queueAdd, queueBind, queueMark, queueRemove } from "../domain/comanda-flow.mjs";

export const errorText = (error: unknown) =>
  isNetworkError(error) ? "Sem resposta do servidor. Tente novamente." : String((error as { message?: string })?.message || "Não foi possível concluir.");

export function useComandaBoard(organizationId: string) {
  const client = useQueryClient();
  const repository = useMemo(() => comandasRepository(organizationId), [organizationId]);
  const queryKey = useMemo(() => ["comandas", "board", organizationId], [organizationId]);
  // O intervalo cobre o que o tempo real perder (aparelho suspenso, rede que caiu).
  const query = useQuery({ queryKey, queryFn: repository.board, refetchInterval: 20_000, staleTime: 2_000 });
  const refresh = useCallback(() => client.invalidateQueries({ queryKey }), [client, queryKey]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = undefined; void refresh(); }, 250);
    };
    let channel = supabase.channel("comandas-" + organizationId);
    for (const table of ["comanda_tabs", "comanda_items", "comanda_payments", "comanda_cards", "comanda_stock_items"]) {
      channel = channel.on("postgres_changes" as never, { event: "*", schema: "public", table, filter: "organization_id=eq." + organizationId }, schedule);
    }
    channel.subscribe();
    return () => { if (timer) clearTimeout(timer); void supabase.removeChannel(channel); };
  }, [organizationId, refresh]);

  return { repository, board: query.data, error: query.error, loading: query.isPending, refresh };
}

export type LaunchEntry = {
  requestId: string; organizationId: string; queuedAt: number; cardNumber: number; label: string; error?: string;
  /** Atendimento que estava na tela quando foi lançado (nulo: cartão ainda livre). */
  expectedTabId: string | null;
} & ({ kind: "plate"; mode: string; grams: number | null } | { kind: "product"; itemId: string; quantity: number });

const STORAGE_KEY = "unionworld.comandas.queue";

/**
 * Lançamentos com o mesmo `requestId` podem ser reenviados sem cobrar duas vezes (o banco reconhece a repetição),
 * por isso a queda do Wi-Fi guarda o lançamento no aparelho em vez de perdê-lo.
 */
export function useLaunchQueue(organizationId: string, refresh: () => unknown) {
  const [queue, setQueue] = useState<LaunchEntry[]>(() => parseQueue(window.localStorage.getItem(STORAGE_KEY)) as LaunchEntry[]);
  const queueRef = useRef(queue);
  const sending = useRef(false);
  const update = useCallback((next: (current: LaunchEntry[]) => LaunchEntry[]) => {
    // Relê o que está guardado: outra aba no mesmo aparelho também mexe na fila.
    let current = queueRef.current;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored !== null) current = parseQueue(stored) as LaunchEntry[];
    } catch { /* memória apenas */ }
    queueRef.current = next(current);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queueRef.current)); } catch { /* memória apenas */ }
    setQueue(queueRef.current);
  }, []);

  const send = useCallback((entry: LaunchEntry, queued: boolean) => {
    const repository = comandasRepository(entry.organizationId);
    // Vai também no primeiro envio: se a saída liberou o cartão nesse meio tempo, o banco recusa em vez de
    // lançar na conta do próximo cliente.
    const resend = queued
      ? { expectedTabId: entry.expectedTabId, ageSeconds: Math.ceil((Date.now() - entry.queuedAt) / 1000) }
      : entry.expectedTabId ? { expectedTabId: entry.expectedTabId, ageSeconds: 0 } : undefined;
    return entry.kind === "plate"
      ? repository.launchPlate(entry.cardNumber, entry.mode, entry.grams, entry.requestId, resend)
      : repository.addProduct(entry.cardNumber, entry.itemId, entry.quantity, entry.requestId, resend);
  }, []);

  const sent = useCallback((entry: LaunchEntry, tabId: string) => {
    update((current) => queueBind(queueRemove(current, entry.requestId), entry, tabId) as LaunchEntry[]);
  }, [update]);

  /** Devolve o atendimento quando registrou e `null` quando guardou para enviar. Recusa vira exceção. */
  const launch = useCallback(async (entry: LaunchEntry) => {
    try {
      const result = await send(entry, false);
      void refresh();
      return result.tab_id;
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      update((current) => queueAdd(current, entry) as LaunchEntry[]);
      notifyAdmin("Sem resposta: " + entry.label + " ficou guardado e será enviado.", "warning");
      return null;
    }
  }, [refresh, send, update]);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (;;) {
        const entry = nextToSend(queueRef.current, organizationId, Date.now()) as LaunchEntry | null;
        if (!entry) break;
        try {
          sent(entry, (await send(entry, true)).tab_id);
          void refresh();
        } catch (error) {
          if (isNetworkError(error)) break;
          update((current) => queueMark(current, entry.requestId, errorText(error)) as LaunchEntry[]);
        }
      }
    } finally {
      sending.current = false;
    }
  }, [organizationId, refresh, send, sent, update]);

  const retry = useCallback(async (entry: LaunchEntry) => {
    try {
      sent(entry, (await send(entry, true)).tab_id);
      void refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  }, [refresh, send, sent]);

  const discard = useCallback((requestId: string) => update((current) => queueRemove(current, requestId) as LaunchEntry[]), [update]);

  useEffect(() => {
    void flush();
    const timer = setInterval(() => void flush(), 15_000);
    const sync = (event: StorageEvent) => { if (event.key === STORAGE_KEY) update((current) => current); };
    window.addEventListener("online", flush);
    window.addEventListener("storage", sync);
    return () => { clearInterval(timer); window.removeEventListener("online", flush); window.removeEventListener("storage", sync); };
  }, [flush, update]);

  return { pending: queue.filter((entry) => entry.organizationId === organizationId), launch, retry, discard };
}
