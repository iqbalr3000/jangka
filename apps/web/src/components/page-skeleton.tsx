import { Skeleton } from "@/components/ui/skeleton";
import { LoadingRows } from "./loading-rows";
import { Page } from "./page";

export function PageSkeleton() {
  return (
    <Page title={<Skeleton className="h-4 w-48" />}>
      <div role="status" aria-label="Loading">
        <LoadingRows rows={6} />
      </div>
    </Page>
  );
}
