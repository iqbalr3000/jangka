import { type DocumentDetail, documentSummary } from "@jangka/shared/document";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MoreHorizontal, PanelRight } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { ErrorBanner } from "@/components/error-banner";
import { BackLink } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/api";
import { collectionsKey, ROOT_ID, ROOT_NAME } from "@/lib/collections";
import { documentsKey } from "@/lib/documents";
import { errorMessage } from "@/lib/form-errors";
import { modKeyLabel } from "@/lib/keyboard";
import { timeAgo } from "@/lib/llm";
import { useStatusChange } from "@/lib/use-status-change";
import { cn } from "@/lib/utils";
import { DocTypeBadge } from "./doc-type-badge";
import { MoveDocumentDialog } from "./move-document-dialog";
import { ReviewActions } from "./review-actions";
import { ReviewersControl } from "./reviewers-control";
import { StatusBlockerDialog } from "./status-blocker-dialog";
import { StatusMenu } from "./status-menu";

export type SaveSummary = {
  state: "idle" | "saving" | "saved" | "error" | "conflict";
  at: string | null;
};

type DocumentHeaderProps = {
  detail: DocumentDetail;
  userId: string;
  save: SaveSummary;
  /** Nothing to review, export or discuss yet: only the title and the menu show. */
  bare: boolean;
  /** Leaves the interview for the empty document; null outside the interview. */
  onWriteMyself: (() => void) | null;
  /** No status changes while the assistant writes. */
  drafting: boolean;
  activityOpen: boolean;
  onToggleActivity: () => void;
  /** Opens the export dialog; viewers can export too. */
  onExport: () => void;
  onShowComments: (sectionKey: string) => void;
};

const saveText = (save: SaveSummary) => {
  switch (save.state) {
    case "saving":
      return "Saving…";
    case "error":
      return "Not saved";
    case "conflict":
      return "Conflict: see section";
    default:
      return save.at ? `Saved · ${timeAgo(save.at)}` : "";
  }
};

export function DocumentHeader({
  detail,
  userId,
  save,
  bare,
  onWriteMyself,
  drafting,
  activityOpen,
  onToggleActivity,
  onExport,
  onShowComments,
}: DocumentHeaderProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { document: doc, collection, level } = detail;
  const [title, setTitle] = useState(doc.title);
  const [moving, setMoving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const change = useStatusChange(doc.id);
  const editable = level === "edit";
  const written = detail.sections.some((s) => s.completeness !== "empty");
  const collectionId = collection?.id ?? ROOT_ID;
  const backLabel =
    collection?.personalOwnerId === userId ? "Personal" : (collection?.name ?? ROOT_NAME);

  useEffect(() => setTitle(doc.title), [doc.title]);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: documentsKey });
    await queryClient.invalidateQueries({ queryKey: collectionsKey });
  };

  const rename = useMutation({
    mutationFn: (next: string) =>
      apiFetch(`/documents/${doc.id}`, {
        method: "PATCH",
        body: { title: next },
        schema: documentSummary,
      }),
    onSuccess: invalidate,
    onError: () => setTitle(doc.title),
  });

  const archive = useMutation({
    mutationFn: () =>
      apiFetch(`/documents/${doc.id}/archive`, { method: "POST", schema: z.undefined() }),
    onSuccess: async () => {
      setArchiving(false);
      await invalidate();
      await navigate({ to: "/c/$collectionId", params: { collectionId } });
    },
  });

  function commitTitle() {
    const next = title.trim();
    if (!next || next === doc.title) return setTitle(doc.title);
    rename.mutate(next);
  }

  return (
    <header className="@container shrink-0 border-b border-border">
      {/* Wraps instead of squeezing the title when the actions don't fit beside it. */}
      <div className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-2.5">
          <BackLink
            to="/c/$collectionId"
            params={{ collectionId }}
            className="hidden max-w-40 min-w-0 truncate @xl:flex"
          >
            {backLabel}
          </BackLink>
          <DocTypeBadge docType={doc.docType} className="hidden shrink-0 @lg:inline-flex" />
          <input
            aria-label="Document title"
            title={title}
            value={title}
            readOnly={!editable}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                setTitle(doc.title);
                event.currentTarget.blur();
              }
            }}
            className="min-w-30 flex-1 truncate rounded-sm bg-transparent px-1 py-0.5 text-[15px] font-semibold outline-none hover:bg-secondary focus:bg-secondary read-only:hover:bg-transparent"
          />
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5">
          <span
            className={cn(
              "text-[13px] whitespace-nowrap text-muted-foreground",
              save.state === "saved" && "sr-only @5xl:not-sr-only",
              (save.state === "error" || save.state === "conflict") && "text-destructive",
            )}
            role="status"
            aria-live="polite"
          >
            {saveText(save)}
          </span>
          {onWriteMyself && (
            <Button variant="ghost" onClick={onWriteMyself}>
              Write it myself
            </Button>
          )}
          {!bare && (
            <>
              <StatusMenu status={doc.status} editable={editable && !drafting} change={change} />
              <ReviewersControl document={doc} />
              <Button
                variant="ghost"
                aria-pressed={activityOpen}
                title={`Activity (${modKeyLabel}.)`}
                onClick={onToggleActivity}
                className="px-2.5 aria-pressed:bg-secondary"
              >
                <PanelRight className="@3xl:hidden" aria-hidden />
                <span className="sr-only @3xl:not-sr-only">Activity</span>
              </Button>
              {doc.status !== "approved" && (
                <Button
                  variant="outline"
                  onClick={onExport}
                  title={`Export (${modKeyLabel}⇧E)`}
                  className="hidden @3xl:inline-flex"
                >
                  Export
                </Button>
              )}
            </>
          )}
          {(editable || !bare) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className="flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary"
                aria-label="Document actions"
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="text-[13px]">
                {!bare && <DropdownMenuItem onSelect={onExport}>Export…</DropdownMenuItem>}
                {editable && (
                  <>
                    <DropdownMenuItem onSelect={() => setMoving(true)}>Move…</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setArchiving(true)}>
                      Archive
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!bare && !drafting && (written || doc.status !== "draft") && (
            <ReviewActions
              document={doc}
              userId={userId}
              editable={editable}
              change={change}
              onExport={onExport}
            />
          )}
        </div>
      </div>

      <StatusBlockerDialog
        change={change}
        sections={detail.sections}
        onShowComments={onShowComments}
      />
      <MoveDocumentDialog
        document={moving ? doc : null}
        userId={userId}
        onClose={() => setMoving(false)}
      />
      <Dialog open={archiving} onOpenChange={setArchiving}>
        <DialogContent className="sm:max-w-110">
          <DialogHeader>
            <DialogTitle>Archive “{doc.title}”?</DialogTitle>
            <DialogDescription>
              It disappears from its collection. Anyone with edit access can restore it from
              Archived.
            </DialogDescription>
          </DialogHeader>
          {archive.error && <ErrorBanner>{errorMessage(archive.error)}</ErrorBanner>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setArchiving(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={archive.isPending}
              onClick={() => archive.mutate()}
            >
              Archive
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}
