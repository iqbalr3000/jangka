import type { DocumentSummary } from "@jangka/shared/document";
import type { ReviewVerdict } from "@jangka/shared/review";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import { errorMessage } from "@/lib/form-errors";
import { myReviewsKey, reviewersQuery } from "@/lib/reviewers";
import type { StatusChange } from "@/lib/use-status-change";

type ReviewActionsProps = {
  document: DocumentSummary;
  userId: string;
  editable: boolean;
  change: StatusChange;
  onExport: () => void;
};

/**
 * The page's primary button follows the document: send it for review, give your verdict or approve
 * it, export it.
 */
export function ReviewActions({
  document,
  userId,
  editable,
  change,
  onExport,
}: ReviewActionsProps) {
  const queryClient = useQueryClient();
  const reviewers = useQuery(reviewersQuery(document.id)).data?.items;
  const mine = reviewers?.find((r) => r.user.id === userId);
  const decide = useMutation({
    mutationFn: (verdict: ReviewVerdict) =>
      apiFetch(`/documents/${document.id}/review`, {
        method: "POST",
        body: { verdict },
        schema: z.undefined(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: reviewersQuery(document.id).queryKey });
      await queryClient.invalidateQueries({ queryKey: myReviewsKey });
    },
  });

  if (document.status === "approved") return <Button onClick={onExport}>Export</Button>;
  if (document.status === "draft") {
    return editable ? (
      <Button disabled={change.isPending} onClick={() => change.mutate("in_review")}>
        Send for review
      </Button>
    ) : null;
  }

  // Whose turn it is depends on the reviewers: no button rather than the wrong one.
  if (!reviewers) return null;

  const approvedByMe = mine?.verdict === "approved";
  return (
    <>
      {mine && (
        <Button
          variant="outline"
          aria-pressed={mine.verdict === "changes_requested"}
          className="aria-pressed:border-status-partial aria-pressed:text-status-partial"
          disabled={decide.isPending}
          onClick={() => decide.mutate("changes_requested")}
        >
          Request changes
        </Button>
      )}
      {mine && !approvedByMe && (
        <Button disabled={decide.isPending} onClick={() => decide.mutate("approved")}>
          Approve
        </Button>
      )}
      {approvedByMe && !editable && (
        <span className="text-[13px] whitespace-nowrap text-status-complete">You approved</span>
      )}
      {editable && (!mine || approvedByMe) && (
        <Button disabled={change.isPending} onClick={() => change.mutate("approved")}>
          Approve document
        </Button>
      )}
      <ConfirmDialog
        open={decide.isError}
        title="Couldn't save your review"
        description={errorMessage(decide.error)}
        onClose={() => decide.reset()}
      />
    </>
  );
}
