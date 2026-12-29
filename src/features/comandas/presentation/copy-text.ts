import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";

export async function copyText(text: string, fallback = "Use o QR.") {
  try {
    await navigator.clipboard.writeText(text);
    notifyAdmin("Código Pix copiado.");
  } catch {
    notifyAdmin("Não foi possível copiar. " + fallback, "error");
  }
}
