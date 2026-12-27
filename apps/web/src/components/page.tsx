import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type PageBarProps = {
  /** Before the title: a back link, a type badge. */
  lead?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** The primary action goes last, so it sits in the same corner on every page. */
  actions?: ReactNode;
};

export function PageBar({ lead, title, meta, actions }: PageBarProps) {
  return (
    // Wraps instead of squeezing the title when the actions don't fit beside it.
    <header className="flex min-h-[53px] shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-border px-4 py-2">
      <div
        className={cn("flex min-w-0 flex-1 items-center gap-2.5", lead ? "basis-72" : "basis-36")}
      >
        {lead}
        {typeof title === "string" ? (
          <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h1>
        ) : (
          title
        )}
        {meta && (
          <span className="hidden shrink-0 text-[13px] text-muted-foreground md:block">{meta}</span>
        )}
      </div>
      {actions && (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1.5">
          {actions}
        </div>
      )}
    </header>
  );
}

type PageProps = PageBarProps & {
  description?: string;
  className?: string;
  children: ReactNode;
};

export function Page({ description, className, children, ...bar }: PageProps) {
  return (
    <div className="flex h-full flex-col">
      <PageBar {...bar} />
      <div className="min-h-0 flex-1 overflow-auto">
        <div
          className={cn(
            "mx-auto flex w-full max-w-280 flex-col gap-6 px-4 pt-6 pb-16 sm:px-8",
            className,
          )}
        >
          {description && <p className="max-w-155 text-sm text-muted-foreground">{description}</p>}
          {children}
        </div>
      </div>
    </div>
  );
}

export const sectionHeadingClass = "text-sm font-semibold";

export function BackLink({ className, children, ...link }: LinkProps & { className?: string }) {
  return (
    <Link
      {...link}
      className={cn(
        "flex shrink-0 items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground",
        className,
      )}
    >
      <ArrowLeft className="size-3.5" aria-hidden />
      {children as ReactNode}
    </Link>
  );
}
