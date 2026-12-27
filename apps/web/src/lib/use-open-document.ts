import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { documentQuery } from "./documents";

/** Where the document being viewed lives, read from the page's own query (never fetches). */
export function useOpenDocument(): { collectionId: string | null; inPersonalTree: boolean } | null {
  const documentId = useRouterState({
    select: (s) => /^\/d\/([^/]+)/.exec(s.location.pathname)?.[1] ?? "",
  });
  const detail = useQuery({ ...documentQuery(documentId), enabled: false }).data;
  if (!documentId || !detail) return null;

  return { collectionId: detail.collection?.id ?? null, inPersonalTree: detail.inPersonalTree };
}
