import type { CollectionDetail, CollectionSummary } from "@jangka/shared/access";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Folder, FolderPlus, MoreHorizontal } from "lucide-react";
import { Fragment, useState } from "react";
import { z } from "zod";
import { DocumentTable } from "@/components/documents/document-table";
import { NewDocumentButton } from "@/components/documents/new-document-button";
import { ErrorBanner } from "@/components/error-banner";
import { Page, sectionHeadingClass } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiFetch } from "@/lib/api";
import {
  collectionDocumentsQuery,
  collectionLabel,
  collectionsKey,
  describeAccess,
  levelLabels,
  ROOT_ID,
  ROOT_NAME,
} from "@/lib/collections";
import { errorMessage } from "@/lib/form-errors";
import { formatDate } from "@/lib/format";
import { ArchiveCollectionDialog } from "./archive-collection-dialog";
import { CollectionNameDialog, type CollectionNameTarget } from "./collection-name-dialog";
import { MoveCollectionDialog } from "./move-collection-dialog";

type CollectionViewProps = { detail: CollectionDetail; userId: string };

export function CollectionView({ detail, userId }: CollectionViewProps) {
  const queryClient = useQueryClient();
  const [nameTarget, setNameTarget] = useState<CollectionNameTarget | null>(null);
  const [moving, setMoving] = useState<CollectionSummary | null>(null);
  const [archiving, setArchiving] = useState<CollectionSummary | null>(null);

  const restore = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/collections/${id}/restore`, { method: "POST", schema: z.undefined() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: collectionsKey }),
  });

  const { collection, access, children, breadcrumbs, archivedAt } = detail;
  const documents = useInfiniteQuery(collectionDocumentsQuery(collection?.id ?? ROOT_ID));
  const documentRows = documents.data?.pages.flatMap((page) => page.items) ?? [];
  const total = documents.data?.pages[0]?.total ?? 0;
  const title = collection ? collectionLabel(collection, userId) : ROOT_NAME;
  const canEdit = access.level === "edit";
  const isPersonalRoot = collection?.personalOwnerId != null;
  const manageable = collection !== null && !isPersonalRoot && canEdit;
  const crumbs = detail.inPersonalTree
    ? breadcrumbs.map((crumb, i) => (i === 0 ? { ...crumb, name: "Personal" } : crumb))
    : breadcrumbs;

  return (
    <Page
      title={title}
      meta={`Access: ${describeAccess(access)}`}
      lead={
        crumbs.length > 0 && (
          <nav
            aria-label="Breadcrumb"
            className="hidden min-w-0 shrink items-center gap-1.5 text-[13px] text-muted-foreground sm:flex"
          >
            {crumbs.map((crumb) => (
              <Fragment key={crumb.id}>
                <Link
                  to="/c/$collectionId"
                  params={{ collectionId: crumb.id }}
                  className="max-w-40 truncate hover:text-foreground"
                >
                  {crumb.name}
                </Link>
                <span aria-hidden>/</span>
              </Fragment>
            ))}
          </nav>
        )
      }
      actions={
        canEdit &&
        !archivedAt && (
          <>
            {manageable && collection && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex size-9 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-secondary"
                  aria-label="Collection actions"
                >
                  <MoreHorizontal className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="text-[13px]">
                  <DropdownMenuItem
                    onSelect={() =>
                      setNameTarget({ kind: "rename", id: collection.id, name: collection.name })
                    }
                  >
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setMoving(collection)}>Move</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setArchiving(collection)}>
                    Archive
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant="outline"
              onClick={() =>
                setNameTarget({
                  kind: "create",
                  parentId: collection?.id ?? null,
                  parentName: title,
                })
              }
            >
              <FolderPlus className="sm:hidden" aria-hidden />
              <span className="sr-only sm:not-sr-only">New collection</span>
            </Button>
            <NewDocumentButton userId={userId} defaultCollectionId={collection?.id ?? ROOT_ID} />
          </>
        )
      }
    >
      {archivedAt && collection && (
        <div className="flex items-center gap-3 rounded-sm border border-border bg-secondary px-3 py-2.5 text-[13px]">
          <span className="flex-1">Archived on {formatDate(archivedAt)}.</span>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={restore.isPending}
              onClick={() => restore.mutate(collection.id)}
            >
              Restore
            </Button>
          )}
        </div>
      )}
      {restore.error && <ErrorBanner>{errorMessage(restore.error)}</ErrorBanner>}

      {children.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <h2 className={sectionHeadingClass}>Collections</h2>
          <section
            aria-label="Collections"
            className="overflow-hidden rounded-md border border-border bg-card"
          >
            {children.map((child) => (
              <Link
                key={child.id}
                to="/c/$collectionId"
                params={{ collectionId: child.id }}
                className="flex items-center gap-3 border-b border-border px-4 py-3 text-sm last:border-b-0 hover:bg-secondary"
              >
                <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate font-medium">{child.name}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {child.documentCount} document{child.documentCount === 1 ? "" : "s"}
                </span>
                {child.level !== "edit" && (
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {levelLabels[child.level]} only
                  </span>
                )}
              </Link>
            ))}
          </section>
        </div>
      )}

      {documents.error && <ErrorBanner>{errorMessage(documents.error)}</ErrorBanner>}
      {documents.isPending ? null : documentRows.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          <h2 className={sectionHeadingClass}>
            Documents{" "}
            <span className="font-normal text-muted-foreground">{total.toLocaleString()}</span>
          </h2>
          <DocumentTable documents={documentRows} />
          {documents.hasNextPage && (
            <Button
              size="sm"
              variant="outline"
              className="self-center"
              disabled={documents.isFetchingNextPage}
              onClick={() => void documents.fetchNextPage()}
            >
              {documents.isFetchingNextPage
                ? "Loading…"
                : `Load more (${(total - documentRows.length).toLocaleString()} left)`}
            </Button>
          )}
        </div>
      ) : (
        <section
          aria-label="Documents"
          className="flex flex-col gap-1 rounded-md border border-border px-6 py-10 text-center"
        >
          <p className="text-sm font-medium">No documents yet.</p>
          {canEdit && !archivedAt && (
            <p className="text-sm text-muted-foreground">
              Start one with New document, or move an existing one here from its ⋯ menu.
            </p>
          )}
        </section>
      )}

      <CollectionNameDialog target={nameTarget} onClose={() => setNameTarget(null)} />
      <MoveCollectionDialog collection={moving} userId={userId} onClose={() => setMoving(null)} />
      <ArchiveCollectionDialog collection={archiving} onClose={() => setArchiving(null)} />
    </Page>
  );
}
