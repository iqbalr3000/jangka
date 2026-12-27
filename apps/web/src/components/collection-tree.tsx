import type { CollectionSummary } from "@jangka/shared/access";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Folder, FolderOpen } from "lucide-react";
import { useCallback, useState } from "react";
import { childrenByParent, collectionPreviewQuery } from "@/lib/collections";
import { activeRowClass } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { DocTypeBadge } from "./documents/doc-type-badge";

const STORAGE_KEY = "jangka.tree.expanded";

function readExpanded(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function useExpanded(): [Set<string>, (id: string) => void] {
  const [expanded, setExpanded] = useState(readExpanded);
  const toggle = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // Preference only lasts for this page load.
      }
      return next;
    });
  }, []);
  return [expanded, toggle];
}

const rowClass =
  "flex h-8.5 min-w-0 flex-1 items-center gap-1.5 rounded-md pr-2.5 pl-1 hover:bg-surface-hover";
const leafClass = "flex h-7.5 min-w-0 items-center gap-2 rounded-md px-2 hover:bg-surface-hover";
const active = { className: activeRowClass };

function TreeDocuments({ collectionId }: { collectionId: string }) {
  const preview = useQuery(collectionPreviewQuery(collectionId));
  if (!preview.data) return null;
  const { items, total } = preview.data;

  return (
    <>
      {items.map((doc) => (
        <li key={doc.id}>
          <Link
            to="/d/$documentId"
            params={{ documentId: doc.id }}
            activeProps={active}
            className={leafClass}
            title={doc.title}
          >
            <DocTypeBadge docType={doc.docType} className="px-1 text-[10px]" />
            <span className="truncate">{doc.title}</span>
          </Link>
        </li>
      ))}
      {total > items.length && (
        <li>
          <Link
            to="/c/$collectionId"
            params={{ collectionId }}
            className={cn(leafClass, "text-muted-foreground")}
          >
            Show all {total}
          </Link>
        </li>
      )}
    </>
  );
}

type TreeProps = {
  items: CollectionSummary[];
  /** The collection of the document being viewed. */
  openCollectionId: string | null;
};

/** Shared collections only; the personal tree lives under "Personal". */
export function CollectionTree({ items, openCollectionId }: TreeProps) {
  const [expanded, toggle] = useExpanded();
  const byParent = childrenByParent(items);
  const roots = (byParent.get(null) ?? []).filter((item) => item.personalOwnerId === null);

  if (roots.length === 0) {
    return <p className="px-4.5 py-1 text-xs text-muted-foreground">No collections yet.</p>;
  }

  function renderNode(node: CollectionSummary) {
    const children = byParent.get(node.id) ?? [];
    const expandable = children.length > 0 || node.documentCount > 0;
    const open = expandable && expanded.has(node.id);
    const Icon = open ? FolderOpen : Folder;

    return (
      <li key={node.id}>
        <div className="flex items-center">
          {expandable ? (
            <button
              type="button"
              onClick={() => toggle(node.id)}
              aria-label={open ? `Collapse ${node.name}` : `Expand ${node.name}`}
              aria-expanded={open}
              className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-hover"
            >
              <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
            </button>
          ) : (
            <span className="size-5 shrink-0" aria-hidden />
          )}
          <Link
            to="/c/$collectionId"
            params={{ collectionId: node.id }}
            activeProps={active}
            className={cn(rowClass, openCollectionId === node.id && !open && activeRowClass)}
          >
            <Icon
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate">{node.name}</span>
            {node.documentCount > 0 && (
              <span className="text-xs font-normal text-muted-foreground">
                {node.documentCount}
              </span>
            )}
          </Link>
        </div>
        {open && (
          <ul className="ml-2.5 flex flex-col gap-0.5 border-l border-border-strong py-0.5 pl-2">
            {children.map(renderNode)}
            {node.documentCount > 0 && <TreeDocuments collectionId={node.id} />}
          </ul>
        )}
      </li>
    );
  }

  return <ul className="flex flex-col gap-0.5 px-2">{roots.map(renderNode)}</ul>;
}
