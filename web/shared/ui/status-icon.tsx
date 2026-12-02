import { Tooltip } from "@/shared/ui/tooltip";
import { Ban, BadgeCheck, Bookmark, CircleDashed, CircleX, Clock, Gift, Globe, Inbox, Lock, MessageSquare, Send, type LucideIcon } from "lucide-react";
import type { JobStatus } from "@/shared/types/csv";

export const STATUS_ICON: Record<JobStatus, LucideIcon> = {
  "": CircleDashed,
  shortlisted: Bookmark,
  applied: Send,
  interview: MessageSquare,
  offer: Gift,
  accepted: BadgeCheck,
  rejected: CircleX,
  skipped: Ban,
};

export const LIFECYCLE_ICON = {
  new: Inbox,
  stale: Clock,
  closed: Lock,
  remote: Globe,
} satisfies Record<string, LucideIcon>;

export type LifecycleKind = keyof typeof LIFECYCLE_ICON;

export function StatusIcon({ status, size = 14, className }: { status: JobStatus; size?: number; className?: string }) {
  const Icon = STATUS_ICON[status] ?? CircleDashed;
  return <Icon size={size} strokeWidth={2} aria-hidden="true" className={className} />;
}

export function LifecycleIcon({ kind, size = 14, className }: { kind: LifecycleKind; size?: number; className?: string }) {
  const Icon = LIFECYCLE_ICON[kind];
  return <Icon size={size} aria-hidden="true" className={className} />;
}

export function StatusActionButton({
  status,
  verb,
  onClick,
  disabled,
}: {
  status: JobStatus;
  verb: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip label={verb}>
      <button
        type="button"
        className={`btn btn-sm row-action-btn row-action-btn--icon status-chip--${status || "none"}`}
        aria-label={verb}
        onClick={onClick}
        disabled={disabled}
      >
        <StatusIcon status={status} size={16} />
      </button>
    </Tooltip>
  );
}
