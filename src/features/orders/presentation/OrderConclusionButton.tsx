import type { ButtonHTMLAttributes } from "react";
import { CircleCheck } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";

type OrderConclusionButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  label?: string;
  loading?: boolean;
  compact?: boolean;
  mobileIconOnly?: boolean;
};

/** Conclusão com o botão primário padrão do CRM e ícone de confirmação. */
export function OrderConclusionButton({
  label = "Concluir OS",
  loading = false,
  compact = false,
  mobileIconOnly = false,
  disabled,
  className = "",
  type = "button",
  ...props
}: OrderConclusionButtonProps) {
  const labelClass = mobileIconOnly ? "whitespace-nowrap max-md:sr-only" : "whitespace-nowrap";

  return <AdminButton
    {...props}
    type={type}
    variant="primary"
    size={compact ? "sm" : "md"}
    disabled={disabled}
    loading={loading}
    loadingText={<span className={labelClass}>Concluindo...</span>}
    aria-label={props["aria-label"] ?? label}
    title={props.title ?? label}
    className={[
      "w-max min-w-max max-w-none shrink-0 enabled:hover:brightness-105 enabled:active:brightness-95",
      compact ? "h-9 !px-3 !gap-1.5" : "",
      mobileIconOnly ? "h-10 max-md:!w-10 max-md:!min-w-10 max-md:!px-0" : "",
      className,
    ].filter(Boolean).join(" ")}
  >
    <span aria-hidden="true" className={["inline-flex shrink-0 items-center border-r border-white/30", compact ? "pr-1.5" : "pr-2", mobileIconOnly ? "max-md:border-0 max-md:pr-0" : ""].filter(Boolean).join(" ")}>
      <CircleCheck className={mobileIconOnly ? "h-4 w-4 shrink-0 max-md:h-5 max-md:w-5" : "h-4 w-4 shrink-0"} />
    </span>
    <span className={labelClass}>{label}</span>
  </AdminButton>;
}
