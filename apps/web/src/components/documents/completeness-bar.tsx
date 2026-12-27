import type { Completeness } from "@jangka/shared/document";
import { writtenCount } from "@/lib/drafting";

/** How much of the document has content, as a bar and in words. */
export function CompletenessBar({ values }: { values: Completeness[] }) {
  const written = writtenCount(values);
  const share = values.length === 0 ? 0 : (written / values.length) * 100;

  return (
    <span className="flex flex-col gap-1" title={`${written} of ${values.length} sections written`}>
      <span className="h-1 overflow-hidden rounded-full bg-border" aria-hidden>
        <span className="block h-full bg-status-complete" style={{ width: `${share}%` }} />
      </span>
      <span className="text-xs text-muted-foreground">
        {written} of {values.length}
      </span>
    </span>
  );
}
