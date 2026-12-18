import { Link2, MessageCircle, UserRound } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

export const CONTACT_CARD_PREFIX = "UNION_CONTACTS_V1\n";

export type SharedContactPhone = { digits: string; display?: string; canonical?: string; kind?: string; waid?: string };
export type SharedContact = { name: string; phones: SharedContactPhone[] };

/** Lê o corpo gravado pelo webhook; devolve null quando a mensagem não tem cartões (mensagens antigas). */
export function parseContactCards(body: string | null | undefined): SharedContact[] | null {
  const text = String(body ?? "");
  if (!text.startsWith(CONTACT_CARD_PREFIX)) return null;
  try {
    const data = JSON.parse(text.slice(CONTACT_CARD_PREFIX.length));
    return Array.isArray(data?.contacts) ? data.contacts as SharedContact[] : null;
  } catch { return null; }
}

/** Telefone para exibir e para iniciar conversa: celular brasileiro usa a forma canônica com nono dígito. */
export function contactPhoneForConversation(phone: SharedContactPhone) {
  return phone.canonical || phone.digits;
}

/**
 * Cartão de contato recebido no WhatsApp. Receber ou exibir o cartão não cria protocolo nem conversa:
 * a ação só aparece com a permissão de nova conversa e abre o formulário já preenchido.
 */
export function WhatsAppContactCards({ body, onStartConversation, onLinkToOrder }: {
  body: string | null | undefined;
  onStartConversation?: (name: string, phone: string) => void;
  onLinkToOrder?: (name: string, phone: string) => void;
}) {
  const contacts = parseContactCards(body);
  if (!contacts?.length) {
    return <p className="flex items-center gap-2 text-sm"><UserRound size={16}/> Contato compartilhado</p>;
  }
  return <div className="flex w-full max-w-[320px] flex-col gap-2">
    {contacts.map((contact, index) => <div key={index} className="rounded-lg border border-border/70 bg-background/40 p-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><UserRound size={19}/></span>
        <p className="min-w-0 truncate text-sm font-semibold">{contact.name || "Contato sem nome"}</p>
      </div>
      {contact.phones.length === 0 && <p className="mt-2 text-xs text-muted-foreground">Sem telefone no cartão.</p>}
      {contact.phones.map(phone => <div key={phone.digits} className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">{phone.display || phone.digits}</span>
        <span className="flex shrink-0 items-center gap-1">
        {onLinkToOrder && <AdminButton variant="tertiary" size="sm" aria-label={`Vincular ${contact.name || phone.digits} a uma OS`}
          onClick={() => onLinkToOrder(contact.name, contactPhoneForConversation(phone))}><Link2 size={14}/> Vincular a uma OS</AdminButton>}
        {onStartConversation && <AdminButton variant="tertiary" size="sm" aria-label={`Nova conversa com ${contact.name || phone.digits}`}
          onClick={() => onStartConversation(contact.name, contactPhoneForConversation(phone))}><MessageCircle size={14}/> Conversar</AdminButton>}
        </span>
      </div>)}
    </div>)}
  </div>;
}
