import type { RailMark } from "@/lib/drafting";
import { cn } from "@/lib/utils";

const glyphs: Record<RailMark, string> = {
  empty: "○",
  partial: "◐",
  complete: "●",
  drafting: "●",
  queued: "○",
};
const colors: Record<RailMark, string> = {
  empty: "text-status-empty",
  partial: "text-status-partial",
  complete: "text-status-complete",
  drafting: "text-primary",
  queued: "text-primary",
};

/** ○ ◐ ●; `label` says it in words, because color and shape alone don't. */
export function SectionStatusIcon({ mark, label }: { mark: RailMark; label: string }) {
  return (
    <span className={cn("inline-flex text-xs", colors[mark])}>
      <span aria-hidden>{glyphs[mark]}</span>
      <span className="sr-only">{label}:</span>
    </span>
  );
}
