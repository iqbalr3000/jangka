import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import type { Assistant } from "@/lib/use-assistant";

type AssistantAlertsProps = {
  assistant: Assistant;
  /** The conversation was never assessed, e.g. the check failed before a reload. */
  unchecked: boolean;
  isAdmin: boolean;
};

/** Failures of the last assistant action, right above the composer. */
export function AssistantAlerts({ assistant, unchecked, isAdmin }: AssistantAlertsProps) {
  const { notice, coverageError } = assistant;
  const idle = assistant.running === null && !assistant.coverageUpdating;

  return (
    <>
      {notice && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md bg-diff-del px-4 py-2.5 text-[13px] text-destructive"
        >
          <span className="min-w-0 flex-1 basis-60">{notice.message}</span>
          {notice.retry && (
            <Button size="sm" variant="outline" onClick={notice.retry}>
              Retry
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={assistant.dismissNotice}>
            Dismiss
          </Button>
        </div>
      )}
      {idle && !notice && (coverageError !== null || unchecked) && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-md border border-status-partial bg-card px-4 py-2.5 text-[13px]"
        >
          <span className="min-w-0 flex-1 basis-60">
            <span className="font-medium">Coverage couldn't be checked.</span>{" "}
            {coverageError && `${coverageError.replace(/\.$/, "")}. `}
            Your messages are saved.
            {isAdmin && (
              <>
                {" "}
                <Link to="/admin/llm" className="text-primary hover:underline">
                  AI settings
                </Link>
              </>
            )}
          </span>
          <Button size="sm" variant="outline" onClick={() => void assistant.retryCoverage()}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}
