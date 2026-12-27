import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ReviewList } from "@/components/documents/review-list";
import { ErrorBanner } from "@/components/error-banner";
import { LoadingRows } from "@/components/loading-rows";
import { Page } from "@/components/page";
import { errorMessage } from "@/lib/form-errors";
import { myReviewsQuery } from "@/lib/reviewers";

export const Route = createFileRoute("/_app/reviews")({
  component: Reviews,
});

function Reviews() {
  const reviews = useQuery(myReviewsQuery);
  const items = reviews.data?.items ?? [];

  return (
    <Page title="Reviews" description="Documents in review that are waiting for your approval.">
      {reviews.error && <ErrorBanner>{errorMessage(reviews.error)}</ErrorBanner>}
      {reviews.isPending && <LoadingRows />}
      {reviews.data && items.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing is waiting for your review.</p>
      )}
      {items.length > 0 && <ReviewList items={items} />}
    </Page>
  );
}
