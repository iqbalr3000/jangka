import { type DocumentSummary, documentSummary } from "@jangka/shared/document";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";
import { collectionsKey } from "./collections";
import { documentQuery } from "./documents";
import { myReviewsKey } from "./reviewers";

/** Moves a document through review; shared by the status menu and the page's primary button. */
export function useStatusChange(documentId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (status: DocumentSummary["status"]) =>
      apiFetch(`/documents/${documentId}/status`, {
        method: "POST",
        body: { status },
        schema: documentSummary,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: documentQuery(documentId).queryKey });
      await queryClient.invalidateQueries({ queryKey: collectionsKey });
      await queryClient.invalidateQueries({ queryKey: myReviewsKey });
    },
  });
}

export type StatusChange = ReturnType<typeof useStatusChange>;
