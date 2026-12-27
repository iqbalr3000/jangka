import { toMarkdown } from "@jangka/export";
import type { DocNode, Section } from "@jangka/shared/document";
import type { CommentAnchor } from "@jangka/shared/review";
import { MoreHorizontal } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { AnchoredThreads } from "@/lib/comment-anchors-extension";
import { sectionAnchor } from "@/lib/documents";
import type { ChipIndex } from "@/lib/requirement-chips";
import type { Proposal, RegisterEditor } from "@/lib/use-assistant";
import { cn } from "@/lib/utils";
import { ReviseProposal } from "./revise-proposal";
import { type SaveState, SectionEditor, type SectionEditorHandle } from "./section-editor";
import { StreamingSection } from "./streaming-section";

type SectionBlockProps = {
  documentId: string;
  section: Section;
  /** Edit access and not locked by the assistant. */
  editable: boolean;
  /** Assistant actions available (edit access, LLM configured, nothing running). */
  canGenerate: boolean;
  /** The conversation covers this section, so a draft would write something. */
  draftable: boolean;
  queued: boolean;
  streaming: string | undefined;
  proposal: Proposal | undefined;
  accepted: boolean;
  busy: boolean;
  seed: DocNode | undefined;
  onSaved: (section: Section) => void;
  onSaveState: (key: string, state: SaveState) => void;
  onRevise: (instruction: string) => void;
  onDraft: () => void;
  /** Drafts an unfinished section again, without asking. */
  onDraftAgain: () => void;
  onAccept: () => void;
  onDiscard: () => void;
  onEdit: () => void;
  onUndo: () => void;
  onAsk: () => void;
  onHistory: () => void;
  openComments: number;
  onComments: () => void;
  chips: ChipIndex;
  anchors: AnchoredThreads;
  onCommentOnText: (anchor: CommentAnchor) => void;
  registerEditor: RegisterEditor;
};

const actionClass =
  "rounded-sm px-1.5 py-1 text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground";
const quietClass =
  "pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100";

/** Shown only when the section needs attention. */
function statusOf({ section, streaming, queued }: SectionBlockProps) {
  if (streaming !== undefined) return { text: "Drafting…", className: "text-primary" };
  if (queued) return { text: "Queued", className: "text-muted-foreground" };
  if (section.cutOff) return { text: "Incomplete", className: "text-status-partial" };
  if (section.completeness === "empty") {
    return { text: "Empty", className: "text-muted-foreground" };
  }
  if (section.completeness === "partial") {
    return { text: "Needs more detail", className: "text-status-partial" };
  }
  return null;
}

export function SectionBlock(props: SectionBlockProps) {
  const { section, streaming, proposal } = props;
  const [revising, setRevising] = useState(false);
  const [instruction, setInstruction] = useState("");
  const editor = useRef<SectionEditorHandle>(null);
  const anchor = sectionAnchor(section.key);
  const empty = section.completeness === "empty";
  const status = statusOf(props);
  const idle = props.canGenerate && !section.retired && !proposal && streaming === undefined;

  function submitRevise(event: FormEvent) {
    event.preventDefault();
    if (!instruction.trim()) return;
    props.onRevise(instruction.trim());
    setRevising(false);
    setInstruction("");
  }

  return (
    <section
      id={anchor}
      aria-labelledby={`${anchor}-title`}
      className="group flex scroll-mt-6 flex-col gap-3"
    >
      <div className="relative flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1">
        <h2 id={`${anchor}-title`} className="text-xl font-semibold tracking-[-0.01em]">
          {section.title}
        </h2>
        {section.retired ? (
          <span
            className="rounded-sm border border-border px-1.5 font-mono text-[11px] text-muted-foreground"
            title="This section isn't in the document's template anymore. Move or clear its content."
          >
            Removed from template
          </span>
        ) : (
          status && (
            <span
              className={cn(
                "text-[13px] pointer-fine:group-hover:opacity-0 pointer-fine:group-focus-within:opacity-0",
                status.className,
              )}
            >
              {status.text}
            </span>
          )
        )}
        {/* With a mouse the actions float over the heading, so hidden ones never take a line. */}
        <span className="ml-auto flex items-center gap-1 rounded-sm pl-2 group-focus-within:bg-card group-hover:bg-card pointer-fine:absolute pointer-fine:top-0 pointer-fine:right-0">
          <button
            type="button"
            onClick={props.onComments}
            className={cn(
              actionClass,
              props.openComments > 0
                ? "order-last text-status-partial hover:text-status-partial"
                : quietClass,
            )}
            aria-label={
              props.openComments > 0
                ? `${props.openComments} open comments on ${section.title}`
                : `Comment on ${section.title}`
            }
          >
            {props.openComments > 0
              ? `${props.openComments} comment${props.openComments === 1 ? "" : "s"}`
              : "Comment"}
          </button>
          <button
            type="button"
            onClick={props.onHistory}
            className={cn(actionClass, quietClass)}
            aria-label={`History of ${section.title}`}
          >
            History
          </button>
          {idle && !empty && (
            <button
              type="button"
              onClick={() => setRevising(true)}
              className={cn(actionClass, quietClass)}
              aria-label={`Revise ${section.title}`}
            >
              Revise
            </button>
          )}
          {idle && props.draftable && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(actionClass, quietClass, "flex size-7 items-center justify-center")}
                aria-label={`Assistant actions for ${section.title}`}
              >
                <MoreHorizontal className="size-4 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="text-[13px]">
                <DropdownMenuItem onSelect={props.onDraft}>
                  {empty ? "Draft this section" : "Redraft this section…"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      </div>

      {revising && idle && (
        <form onSubmit={submitRevise} className="flex gap-2">
          <Input
            aria-label={`What to change in ${section.title}`}
            autoFocus
            placeholder="e.g. Make every requirement measurable"
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setRevising(false)}
            className="h-8 bg-card text-[13px]"
          />
          <Button size="sm" type="submit" disabled={!instruction.trim()}>
            Revise
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setRevising(false)}>
            Cancel
          </Button>
        </form>
      )}

      {section.cutOff && idle && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-partial px-3 py-2 text-[13px]">
          <span className="min-w-0 flex-1 basis-60">
            The AI stopped before finishing this section.
          </span>
          <Button size="sm" variant="outline" onClick={props.onDraftAgain}>
            Draft again
          </Button>
          <Button size="sm" variant="ghost" onClick={() => editor.current?.save()}>
            Keep as is
          </Button>
        </div>
      )}

      {proposal && (
        <ReviseProposal
          current={toMarkdown(section.content)}
          proposal={proposal}
          busy={props.busy}
          onDiscard={props.onDiscard}
          onEdit={props.onEdit}
          onAccept={props.onAccept}
        />
      )}

      {props.accepted && (
        <p className="flex items-center gap-2 text-[13px]" role="status">
          <span className="text-status-complete" aria-hidden>
            ●
          </span>
          Accepted · saved as revision {section.revision}
          <Button size="xs" variant="ghost" onClick={props.onUndo} disabled={props.busy}>
            Undo
          </Button>
        </p>
      )}

      {streaming !== undefined ? (
        <StreamingSection markdown={streaming} />
      ) : (
        !proposal && (
          <>
            <SectionEditor
              ref={editor}
              documentId={props.documentId}
              section={section}
              editable={props.editable}
              onSaved={props.onSaved}
              onSaveState={props.onSaveState}
              seed={props.seed}
              chips={props.chips}
              anchors={props.anchors}
              onCommentOnText={props.onCommentOnText}
              registerEditor={props.registerEditor}
            />
            {empty && idle && (
              <button
                type="button"
                onClick={props.onAsk}
                className="self-start text-[13px] text-primary hover:underline"
              >
                Ask the assistant about this
              </button>
            )}
          </>
        )
      )}
    </section>
  );
}
