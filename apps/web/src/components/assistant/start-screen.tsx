import type { DocumentRef, DocumentSummary } from "@jangka/shared/document";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { docTypeLabels } from "@/lib/trace";

type DocType = DocumentSummary["docType"];

const questions: Record<DocType, string> = {
  brd: "What problem should this BRD solve?",
  prd: "What problem should this PRD solve?",
  tsd: "What are you going to build?",
};

export const startPlaceholders: Record<DocType, string> = {
  brd: "For example: finance spends two days a month matching refunds by hand…",
  prd: "For example: customers wait a week for refunds and have to contact support…",
  tsd: "For example: a refund service that pays out within 24 hours…",
};

type StartScreenProps = {
  docType: DocType;
  /** The document this one can be drafted from. */
  source: DocumentRef | null;
  /** Until the user types: then Send is the next step. */
  sourceIsPrimary: boolean;
  onDraftFromSource: () => void;
  onWriteMyself: () => void;
  /** Failures, then the composer. */
  children: ReactNode;
};

/** The first step of a new document: one question, or a draft from its source. */
export function StartScreen({
  docType,
  source,
  sourceIsPrimary,
  onDraftFromSource,
  onWriteMyself,
  children,
}: StartScreenProps) {
  return (
    <div className="mx-auto flex w-full max-w-158 flex-col gap-5 px-4 pt-10 pb-10 sm:pt-24">
      <div className="flex flex-col gap-2">
        <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.02em]">
          {questions[docType]}
        </h2>
        <p className="text-base text-muted-foreground">
          {source
            ? `Draft it from the ${docTypeLabels[source.docType]}, or tell the assistant what is different this time.`
            : "Write it roughly or paste meeting notes. The assistant asks about what's missing, then drafts the document."}
        </p>
      </div>
      {source && (
        <Button
          variant={sourceIsPrimary ? "default" : "outline"}
          onClick={onDraftFromSource}
          className="h-auto min-h-9 max-w-full self-start text-left whitespace-normal"
        >
          Draft from {source.title}
        </Button>
      )}
      <div className="flex flex-col gap-2">{children}</div>
      <button
        type="button"
        onClick={onWriteMyself}
        className="self-start text-[13px] font-medium text-primary hover:underline"
      >
        Write it myself instead
      </button>
    </div>
  );
}
