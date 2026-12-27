import type { CollectionSummary } from "@jangka/shared/access";
import type { DocumentSummary } from "@jangka/shared/document";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { DocTypeBadge } from "@/components/documents/doc-type-badge";
import { DocumentTable } from "@/components/documents/document-table";
import { NewDocumentButton } from "@/components/documents/new-document-button";
import { type DocType, NewDocumentDialog } from "@/components/documents/new-document-dialog";
import { ReviewList } from "@/components/documents/review-list";
import { ErrorBanner } from "@/components/error-banner";
import { LlmBanner } from "@/components/llm/llm-banner";
import { LoadingRows } from "@/components/loading-rows";
import { Page, sectionHeadingClass } from "@/components/page";
import {
  childrenByParent,
  collectionLabel,
  collectionTreeQuery,
  ROOT_NAME,
} from "@/lib/collections";
import { recentDocumentsQuery } from "@/lib/documents";
import { errorMessage } from "@/lib/form-errors";
import { myReviewsQuery } from "@/lib/reviewers";

export const Route = createFileRoute("/_app/")({
  component: Home,
});

const EXAMPLES_NAME = "Examples";

const STARTERS: { type: DocType; name: string; when: string }[] = [
  {
    type: "brd",
    name: "Business requirements",
    when: "Agree on the problem and why it is worth solving.",
  },
  {
    type: "prd",
    name: "Product requirements",
    when: "Describe what to build, for whom, and how it is judged.",
  },
  {
    type: "tsd",
    name: "Technical specification",
    when: "Settle how it will be built before the work starts.",
  },
];

function Home() {
  const { me } = Route.useRouteContext();
  const userId = me.user.id;
  const recent = useQuery(recentDocumentsQuery);
  const reviews = useQuery(myReviewsQuery).data?.items ?? [];
  const collections = useQuery(collectionTreeQuery).data?.items ?? [];
  const shared = (childrenByParent(collections).get(null) ?? []).filter(
    (collection) => collection.personalOwnerId === null,
  );
  const collectionById = new Map(collections.map((collection) => [collection.id, collection]));
  const documents = recent.data?.items ?? [];
  const examples = shared.find((collection) => collection.name === EXAMPLES_NAME);

  function collectionName(document: DocumentSummary): string {
    if (document.collectionId === null) return ROOT_NAME;
    const collection = collectionById.get(document.collectionId);
    return collection ? collectionLabel(collection, userId) : "";
  }

  return (
    <Page title="Home" actions={<NewDocumentButton userId={userId} />}>
      {me.user.isAdmin && <LlmBanner />}
      {recent.error && <ErrorBanner>{errorMessage(recent.error)}</ErrorBanner>}
      {recent.isPending && <LoadingRows />}
      {recent.data && documents.every((document) => document.collectionId === examples?.id) && (
        <Starters userId={userId} examples={examples} />
      )}
      {documents.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <h2 className={sectionHeadingClass}>Recent documents</h2>
          <DocumentTable documents={documents} label="Recent documents" detail={collectionName} />
        </div>
      )}
      {reviews.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <h2 className={sectionHeadingClass}>Waiting for your review</h2>
          <ReviewList items={reviews} />
        </div>
      )}
      {shared.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <h2 className={sectionHeadingClass}>Collections</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shared.map((collection) => (
              <Link
                key={collection.id}
                to="/c/$collectionId"
                params={{ collectionId: collection.id }}
                className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-card px-4 py-3.5 text-[13px] hover:bg-secondary"
              >
                <span className="truncate text-sm font-medium">{collection.name}</span>
                <span className="text-muted-foreground">
                  {collection.documentCount} document{collection.documentCount === 1 ? "" : "s"}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </Page>
  );
}

/** Home before the first own document: what each type is for, one click from starting it. */
function Starters({
  userId,
  examples,
}: {
  userId: string;
  examples: CollectionSummary | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<DocType>("prd");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">What do you want to write?</h2>
        <p className="text-sm text-muted-foreground">
          The assistant asks about what is missing, then drafts the document with you.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {STARTERS.map((starter) => (
          <button
            key={starter.type}
            type="button"
            onClick={() => {
              setType(starter.type);
              setOpen(true);
            }}
            className="flex flex-col items-start gap-2 rounded-md border border-border bg-card p-4 text-left text-[13px] hover:border-primary"
          >
            <DocTypeBadge docType={starter.type} />
            <span className="text-sm font-medium">{starter.name}</span>
            <span className="text-muted-foreground">{starter.when}</span>
          </button>
        ))}
      </div>
      {examples && (
        <Link
          to="/c/$collectionId"
          params={{ collectionId: examples.id }}
          className="self-start text-[13px] text-primary hover:underline"
        >
          See finished examples
        </Link>
      )}
      <NewDocumentDialog open={open} onOpenChange={setOpen} userId={userId} defaultType={type} />
    </div>
  );
}
