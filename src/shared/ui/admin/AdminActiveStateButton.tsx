import type React from "react";
import { Pause, Play } from "lucide-react";
import { AdminIconButton } from "./AdminLayout";

type AdminActiveStateButtonProps = {
  active: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  loading?: boolean;
  entityLabel?: string;
  className?: string;
  iconSize?: number;
};

export function AdminActiveStateButton({
  active,
  onClick,
  disabled,
  loading,
  entityLabel,
  className,
  iconSize = 15,
}: AdminActiveStateButtonProps) {
  const action = active ? "Inativar" : "Ativar";
  const label = entityLabel?.trim() ? `${action} ${entityLabel.trim()}` : action;

  return <AdminIconButton
    ariaLabel={label}
    title={label}
    variant={active ? "warning" : "success"}
    disabled={disabled}
    loading={loading}
    onClick={onClick}
    className={className}
  >
    {active ? <Pause size={iconSize} /> : <Play size={iconSize} />}
  </AdminIconButton>;
}
