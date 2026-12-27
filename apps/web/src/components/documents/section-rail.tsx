import { Loader2 } from "lucide-react";
import { useRef } from "react";
import type { Phase, RailMark, RailRow } from "@/lib/drafting";
import { cn } from "@/lib/utils";
import { SectionStatusIcon } from "./section-status-icon";

const labels: Record<Phase, Record<RailMark, string>> = {
  interview: {
    empty: "Not covered",
    partial: "Partly covered",
    complete: "Covered",
    drafting: "Drafting",
    queued: "Queued",
  },
  document: {
    empty: "Empty",
    partial: "Needs more detail",
    complete: "Complete",
    drafting: "Drafting",
    queued: "Queued",
  },
};

type SectionRailProps = {
  heading: string;
  rows: RailRow[];
  phase: Phase;
  current: string | null;
  /** The last reply's coverage is still being assessed. */
  updating: boolean;
  /** The column; without it only the summary line shows, whatever the width. */
  column: boolean;
  onSelect: (key: string) => void;
};

function Updating() {
  return (
    <span
      role="status"
      className="flex items-center gap-1 text-xs font-normal text-muted-foreground"
    >
      <Loader2 className="size-3 animate-spin" aria-hidden />
      Updating…
    </span>
  );
}

type RowsProps = Pick<SectionRailProps, "rows" | "phase" | "current" | "onSelect">;

function Rows({ rows, phase, current, onSelect }: RowsProps) {
  return (
    <ol className="flex flex-col gap-0.5 text-[13px]">
      {rows.map((row) => (
        <li key={row.key}>
          <button
            type="button"
            aria-current={row.key === current ? "location" : undefined}
            onClick={() => onSelect(row.key)}
            className={cn(
              "flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left hover:bg-secondary",
              row.key === current && "bg-secondary font-medium",
            )}
          >
            <SectionStatusIcon mark={row.mark} label={labels[phase][row.mark]} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="break-words">{row.title}</span>
              {row.note && (
                <span
                  className={cn(
                    "text-xs font-normal break-words",
                    row.mark === "drafting" ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {row.note}
                </span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * Every section with its state and what it still needs. A column when the document area has room
 * for one, otherwise a line that opens the list.
 */
export function SectionRail({
  heading,
  rows,
  phase,
  current,
  updating,
  column,
  onSelect,
}: SectionRailProps) {
  const summary = useRef<HTMLDetailsElement>(null);
  const list = { rows, phase, current };

  function selectAndClose(key: string) {
    if (summary.current) summary.current.open = false;
    onSelect(key);
  }

  return (
    <>
      {column && (
        <nav
          aria-label="Sections"
          className="hidden w-58 shrink-0 flex-col gap-2 overflow-auto border-r border-border px-3 py-4 @3xl:flex"
        >
          <span className="flex items-center justify-between gap-2 px-2 text-[13px] font-semibold">
            {heading}
            {updating && <Updating />}
          </span>
          <Rows {...list} onSelect={onSelect} />
        </nav>
      )}
      <details
        ref={summary}
        className={cn("group/rail shrink-0 border-b border-border", column && "@3xl:hidden")}
      >
        <summary className="flex cursor-pointer items-center gap-2 px-4 py-2.5 text-[13px] font-medium">
          <span className="flex-1">{heading}</span>
          {updating && <Updating />}
          <span className="text-xs font-normal text-muted-foreground group-open/rail:hidden">
            Show sections
          </span>
        </summary>
        <nav aria-label="Sections" className="max-h-[50dvh] overflow-auto px-2 pb-2">
          <Rows {...list} onSelect={selectAndClose} />
        </nav>
      </details>
    </>
  );
}
