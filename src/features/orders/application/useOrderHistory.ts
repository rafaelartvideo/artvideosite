import { systemErrorMessage } from "@/shared/domain/error-message";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createServiceOrderHistoryNote,
  listServiceOrderHistoryNotes,
} from "../infrastructure/orders.repository";

type ToastMessage = { msg: string; type: "success" | "error" };
type ProfileOption = { id: string; full_name?: string | null };

export function useOrderHistory({
  orderId,
  userId,
  profiles,
  showToast,
}: {
  orderId?: string;
  userId?: string;
  profiles: ProfileOption[];
  showToast: (toast: ToastMessage) => void;
}) {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [text, setText] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [sort, setSort] = useState<"desc" | "asc">("desc");

  const notesQuery = useQuery({
    queryKey: ["orders", "history-notes", orderId || ""],
    enabled: Boolean(orderId),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await listServiceOrderHistoryNotes(orderId!);
      if (error) throw error;
      return data || [];
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const content = text.trim();
      if (!orderId || !userId || !content) throw new Error("Registro inválido.");
      const { data, error } = await createServiceOrderHistoryNote({
        serviceOrderId: orderId,
        authorId: userId,
        content,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["orders", "history-notes", orderId || ""] });
      setText("");
      setModalOpen(false);
      showToast({ msg: "Registro adicionado ao histórico.", type: "success" });
    },
    onError: (error: any) => {
      showToast({ msg: `Não foi possível registrar no histórico: ${systemErrorMessage(error, "Erro desconhecido")}`, type: "error" });
    },
  });

  const entries = useMemo(() => {
    const written = (notesQuery.data || []).filter((item: any) => item.entry_source === "manual").map((item: any) => ({
      id: `note-${item.id}`,
      type: "note" as const,
      authorId: item.author_id,
      author: profiles.find((profile) => profile.id === item.author_id)?.full_name || "Usuário não informado",
      title: "Registro da equipe",
      content: item.content,
      createdAt: item.created_at,
    }));
    return written
      .filter((item) => !userFilter || item.authorId === userFilter)
      .filter((item) => !dateFilter || new Date(item.createdAt).toISOString().slice(0, 10) === dateFilter)
      .sort((left, right) => (new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()) * (sort === "asc" ? 1 : -1));
  }, [notesQuery.data, profiles, userFilter, dateFilter, sort]);

  const authorOptions = useMemo(() => {
    const seen = new Set<string>();
    return profiles
      .filter((profile) => Boolean(profile.id) && !seen.has(profile.id) && seen.add(profile.id))
      .map((profile) => ({ id: profile.id, name: profile.full_name?.trim() || "Usuário não informado" }))
      .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  }, [profiles]);

  const resetPageState = () => {
    setModalOpen(false);
    setText("");
  };

  return {
    modalOpen, setModalOpen, text, setText,
    userFilter, setUserFilter, dateFilter, setDateFilter, sort, setSort,
    entries, authorOptions, total: (notesQuery.data || []).filter((item: any) => item.entry_source === "manual").length,
    loading: notesQuery.isLoading, saving: createMutation.isPending,
    submit: () => createMutation.mutate(), resetPageState,
    clearFilters: () => { setUserFilter(""); setDateFilter(""); setSort("desc"); },
  };
}
