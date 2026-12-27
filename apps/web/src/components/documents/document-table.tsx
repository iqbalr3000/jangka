import type { DocumentSummary } from "@jangka/shared/document";
import { Link } from "@tanstack/react-router";
import { timeAgo } from "@/lib/llm";
import { statusLabels } from "@/lib/review";
import { CompletenessBar } from "./completeness-bar";
import { DocTypeBadge } from "./doc-type-badge";

type DocumentTableProps = {
  documents: DocumentSummary[];
  label?: string;
  /** A second line under the title, e.g. the collection. */
  detail?: (document: DocumentSummary) => string;
};

export function DocumentTable({ documents, label = "Documents", detail }: DocumentTableProps) {
  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-md border border-border bg-card text-[13px]"
    >
      {documents.map((doc) => (
        <Link
          key={doc.id}
          to="/d/$documentId"
          params={{ documentId: doc.id }}
          className="grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-4 py-3 last:border-b-0 hover:bg-secondary sm:grid-cols-[44px_minmax(0,1fr)_80px_88px_80px]"
        >
          <DocTypeBadge docType={doc.docType} className="justify-self-start" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{doc.title}</span>
            {detail && <span className="truncate text-muted-foreground">{detail(doc)}</span>}
          </span>
          <span className="hidden sm:block">{statusLabels[doc.status]}</span>
          <span className="hidden sm:block">
            <CompletenessBar values={doc.completeness} />
          </span>
          <span className="text-muted-foreground">{timeAgo(doc.updatedAt)}</span>
        </Link>
      ))}
    </section>
  );
}
