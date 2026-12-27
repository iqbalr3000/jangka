import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NewDocumentDialog } from "./new-document-dialog";

type NewDocumentButtonProps = { userId: string; defaultCollectionId?: string | null };

export function NewDocumentButton({ userId, defaultCollectionId }: NewDocumentButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button title="New document (N)" onClick={() => setOpen(true)}>
        New document
      </Button>
      <NewDocumentDialog
        open={open}
        onOpenChange={setOpen}
        userId={userId}
        defaultCollectionId={defaultCollectionId}
      />
    </>
  );
}
