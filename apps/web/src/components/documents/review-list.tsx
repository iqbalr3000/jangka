import type { MyReview } from "@jangka/shared/review";
import { Link } from "@tanstack/react-router";
import { timeAgo } from "@/lib/llm";
import { verdictLabels } from "@/lib/reviewers";
import { cn } from "@/lib/utils";
import { CompletenessBar } from "./completeness-bar";
import { DocTypeBadge } from "./doc-type-badge";

/** Documents in review that wait for the user's verdict. */
export function ReviewList({ items }: { items: MyReview[] }) {
  return (
    <section
      aria-label="Waiting for my review"
      className="overflow-hidden rounded-md border border-border bg-card text-[13px]"
    >
      {items.map((item) => (
        <Link
          key={item.id}
          to="/d/$documentId"
          params={{ documentId: item.id }}
          className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-4 py-3 last:border-b-0 hover:bg-secondary sm:grid-cols-[44px_minmax(0,1fr)_120px_88px]"
        >
          <DocTypeBadge docType={item.docType} className="justify-self-start" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{item.title}</span>
            <span className="truncate text-muted-foreground">
              {item.collectionName}
              {item.requestedAt ? ` · sent for review ${timeAgo(item.requestedAt)}` : ""}
            </span>
          </span>
          <span className={cn(item.myVerdict ? "text-status-partial" : "text-muted-foreground")}>
            {item.myVerdict ? verdictLabels[item.myVerdict] : "Pending"}
          </span>
          <span className="hidden sm:block">
            <CompletenessBar values={item.completeness} />
          </span>
        </Link>
      ))}
    </section>
  );
}
