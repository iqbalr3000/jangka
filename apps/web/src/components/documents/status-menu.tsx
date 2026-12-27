import type { DocumentSummary } from "@jangka/shared/document";
import { STATUS_TRANSITIONS } from "@jangka/shared/review";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { statusLabels, transitionLabels } from "@/lib/review";
import type { StatusChange } from "@/lib/use-status-change";
import { cn } from "@/lib/utils";

type Status = DocumentSummary["status"];

type StatusMenuProps = { status: Status; editable: boolean; change: StatusChange };

const tone: Record<Status, string> = {
  draft: "border-border text-muted-foreground",
  in_review: "border-status-partial text-status-partial",
  approved: "border-status-complete text-status-complete",
};

/** Editors move the document through review; others see a badge. */
export function StatusMenu({ status, editable, change }: StatusMenuProps) {
  const badge = cn(
    "flex shrink-0 items-center gap-1 rounded-sm border px-2 py-0.5 text-xs whitespace-nowrap",
    tone[status],
  );
  if (!editable) return <span className={badge}>{statusLabels[status]}</span>;

  const next: readonly Status[] = STATUS_TRANSITIONS[status];
  const labels: Partial<Record<Status, string>> = transitionLabels[status];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={badge} aria-label={`Status: ${statusLabels[status]}`}>
        {statusLabels[status]}
        <ChevronDown className="size-3" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="text-[13px]">
        {next.map((target) => (
          <DropdownMenuItem
            key={target}
            disabled={change.isPending}
            onSelect={() => change.mutate(target)}
          >
            {labels[target] ?? statusLabels[target]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
