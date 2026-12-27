import type { Section } from "@jangka/shared/document";
import { pendingReviewsDetails } from "@jangka/shared/review";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiError } from "@/lib/api";
import { errorMessage } from "@/lib/form-errors";
import type { StatusChange } from "@/lib/use-status-change";

const openCommentsDetails = z.object({ sections: z.array(z.string()) });

type Blocker =
  | { kind: "comments"; sections: string[] }
  | { kind: "reviews"; reviewers: { id: string; name: string }[] };

/** Why the server refused an approval; null for other errors. */
function blockerOf(error: unknown): Blocker | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "open_comments") {
    const parsed = openCommentsDetails.safeParse(error.details);
    return { kind: "comments", sections: parsed.success ? parsed.data.sections : [] };
  }
  if (error.code === "pending_reviews") {
    const parsed = pendingReviewsDetails.safeParse(error.details);
    return { kind: "reviews", reviewers: parsed.success ? parsed.data.reviewers : [] };
  }
  return null;
}

type StatusBlockerDialogProps = {
  change: StatusChange;
  sections: Section[];
  /** Opens the Comments tab on a section (approval blocked by open threads). */
  onShowComments: (sectionKey: string) => void;
};

/** Says why a status change was refused and what has to happen first. */
export function StatusBlockerDialog({
  change,
  sections,
  onShowComments,
}: StatusBlockerDialogProps) {
  const blocker = blockerOf(change.error);
  const titles = new Map(sections.map((s) => [s.key, s.title]));
  const close = () => change.reset();

  return (
    <Dialog open={change.isError} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-110">
        <DialogHeader>
          <DialogTitle>
            {blocker?.kind === "comments"
              ? "Resolve comments before approving"
              : blocker?.kind === "reviews"
                ? "Waiting for reviewers"
                : "Couldn't change the status"}
          </DialogTitle>
          <DialogDescription>
            {blocker?.kind === "comments"
              ? "These sections still have open review threads:"
              : blocker?.kind === "reviews"
                ? "Every reviewer has to approve first. Still to approve:"
                : errorMessage(change.error)}
          </DialogDescription>
        </DialogHeader>
        {blocker && (
          <ul className="flex flex-col gap-1 text-sm">
            {(blocker.kind === "comments"
              ? blocker.sections.map((key) => ({ id: key, label: titles.get(key) ?? key }))
              : blocker.reviewers.map((r) => ({ id: r.id, label: r.name }))
            ).map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <span className="size-1.5 rounded-full bg-status-partial" aria-hidden />
                {item.label}
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
          {blocker?.kind === "comments" && (
            <Button
              onClick={() => {
                close();
                onShowComments(blocker.sections[0] ?? "");
              }}
            >
              Show comments
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
