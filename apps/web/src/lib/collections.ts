import {
  type AccessView,
  archivedCollectionList,
  type CollectionSummary,
  collectionDetail,
  collectionDocumentList,
  collectionList,
  type Level,
} from "@jangka/shared/access";
import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { apiFetch } from "./api";

/** Prefix for every collection query; invalidate it after any collection or grant change. */
export const collectionsKey = ["collections"] as const;

export const collectionTreeQuery = queryOptions({
  queryKey: [...collectionsKey, "tree"],
  queryFn: () => apiFetch("/collections", { schema: collectionList }),
});

export const collectionItemsQuery = (id: string) =>
  queryOptions({
    queryKey: [...collectionsKey, "items", id],
    queryFn: () => apiFetch(`/collections/${id}/items`, { schema: collectionDetail }),
  });

/** A collection's documents, 50 per page, most recently updated first. */
export const collectionDocumentsQuery = (id: string) =>
  infiniteQueryOptions({
    queryKey: [...collectionsKey, "documents", id],
    queryFn: ({ pageParam }) =>
      apiFetch(
        `/collections/${id}/documents${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`,
        { schema: collectionDocumentList },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });

const PREVIEW_SIZE = 5;

/** The newest few documents of a collection, for the sidebar tree. */
export const collectionPreviewQuery = (id: string) =>
  queryOptions({
    queryKey: [...collectionsKey, "preview", id],
    queryFn: () =>
      apiFetch(`/collections/${id}/documents?limit=${PREVIEW_SIZE}`, {
        schema: collectionDocumentList,
      }),
  });

export const personalCollectionQuery = queryOptions({
  queryKey: [...collectionsKey, "personal"],
  queryFn: () => apiFetch("/collections/personal", { schema: collectionDetail }),
});

export const archivedCollectionsQuery = queryOptions({
  queryKey: [...collectionsKey, "archived"],
  queryFn: () => apiFetch("/collections/archived", { schema: archivedCollectionList }),
});

export const ROOT_NAME = "Our documents";
/** The API's id for documents and collections outside any collection. */
export const ROOT_ID = "root";

export const levelLabels: Record<Level, string> = {
  edit: "Edit",
  view: "View",
  none: "No access",
};

export function collectionLabel(collection: CollectionSummary, userId: string): string {
  return collection.personalOwnerId === userId ? "Personal" : collection.name;
}

/** "Edit (via Engineering)" — why the viewer has their level. */
export function describeAccess({ level, reason }: AccessView): string {
  const label = levelLabels[level];
  switch (reason.kind) {
    case "admin":
      return `${label} (admin)`;
    case "owner":
      return `${label} (your personal collection)`;
    case "grant":
      return `${label} (via ${reason.groupName})`;
    case "none":
      return label;
  }
}

/** parentId → children, sorted by name; key `null` holds the top level. */
export function childrenByParent<T extends { id: string; parentId: string | null; name: string }>(
  items: readonly T[],
): Map<string | null, T[]> {
  const map = new Map<string | null, T[]>();
  for (const item of items) {
    const list = map.get(item.parentId) ?? [];
    list.push(item);
    map.set(item.parentId, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return map;
}

export function subtreeIds(
  items: readonly { id: string; parentId: string | null }[],
  rootId: string,
): Set<string> {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of items) {
      if (item.parentId !== null && ids.has(item.parentId) && !ids.has(item.id)) {
        ids.add(item.id);
        grew = true;
      }
    }
  }
  return ids;
}

export type DestinationOption = {
  id: string | null;
  label: string;
  depth: number;
  /** Whose personal tree it is in (grants don't apply there); null for shared collections. */
  personalOwnerId: string | null;
};

/** Who can open a document filed there, in words. Admins can open every collection. */
export function visibilityText(destination: DestinationOption, userId: string): string {
  if (destination.personalOwnerId === userId) return "Only you and admins can see it.";
  if (destination.personalOwnerId) return "Only its owner and admins can see it.";
  return `People with access to ${destination.label} can see it.`;
}

/**
 * Collections the user can edit, as an indented list (root first when editable).
 * `excludeId` drops a collection and its subtree (a collection can't move into itself).
 */
export function editableDestinations(
  items: CollectionSummary[],
  rootEditable: boolean,
  userId: string,
  excludeId?: string,
): DestinationOption[] {
  const excluded = excludeId ? subtreeIds(items, excludeId) : new Set<string>();
  const byParent = childrenByParent(items);
  const options: DestinationOption[] = rootEditable
    ? [{ id: null, label: ROOT_NAME, depth: 0, personalOwnerId: null }]
    : [];
  const walk = (parentId: string | null, depth: number, treeOwnerId: string | null) => {
    for (const item of byParent.get(parentId) ?? []) {
      if (excluded.has(item.id)) continue;
      const personalOwnerId = treeOwnerId ?? item.personalOwnerId;
      if (item.level === "edit") {
        options.push({
          id: item.id,
          label: collectionLabel(item, userId),
          depth,
          personalOwnerId,
        });
      }
      walk(item.id, depth + 1, personalOwnerId);
    }
  };
  walk(null, rootEditable ? 1 : 0, null);
  return options;
}
