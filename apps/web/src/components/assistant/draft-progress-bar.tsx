import type { Section } from "@jangka/shared/document";
import { Button } from "@/components/ui/button";
import { draftPosition } from "@/lib/drafting";
import type { DraftProgress } from "@/lib/use-assistant";

type DraftProgressBarProps = { draft: DraftProgress; sections: Section[]; onStop: () => void };

/** Takes the composer's place while a draft runs, with Stop where Send was. */
export function DraftProgressBar({ draft, sections, onStop }: DraftProgressBarProps) {
  const current = sections.find((s) => s.key === draft.current)?.title;

  return (
    <div className="flex items-center gap-3 rounded-[10px] border border-border-strong bg-card p-3 shadow-float">
      <span className="min-w-0 flex-1 truncate pl-1 text-sm" role="status">
        <span className="font-medium">{current ? `Drafting ${current}` : "Drafting…"}</span>{" "}
        <span className="text-muted-foreground">{draftPosition(draft)}</span>
      </span>
      <Button variant="outline" onClick={onStop}>
        Stop
      </Button>
    </div>
  );
}
