import { useRouterState } from "@tanstack/react-router";
import { Menu, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { isPlainKey, modKeyLabel } from "@/lib/keyboard";
import { CommandPalette } from "./command-palette";
import { NewDocumentDialog } from "./documents/new-document-dialog";
import { NotificationBell } from "./notification-bell";
import type { ShellUser } from "./shell-types";
import { UserMenu } from "./user-menu";
import { Wordmark } from "./wordmark";

type TopBarProps = { user?: ShellUser; onOpenMenu: () => void };

export function TopBar({ user, onOpenMenu }: TopBarProps) {
  const [creating, setCreating] = useState(false);
  const [searching, setSearching] = useState(false);

  // ⌘K / Ctrl K opens the command palette anywhere in the app; N starts a new document.
  useEffect(() => {
    if (!user) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setSearching(true);
      } else if (isPlainKey(event, "n")) {
        event.preventDefault();
        setCreating(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [user]);
  // New documents default to the collection being viewed.
  const currentCollectionId = useRouterState({
    select: (s) => /^\/c\/([^/]+)/.exec(s.location.pathname)?.[1] ?? null,
  });

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-4">
      <button
        type="button"
        aria-label="Open navigation"
        onClick={onOpenMenu}
        className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-hover md:hidden"
      >
        <Menu className="size-4" aria-hidden />
      </button>
      <Wordmark className="shrink-0 md:w-56" />
      <button
        type="button"
        disabled={!user}
        onClick={() => setSearching(true)}
        className="ml-auto flex size-9 min-w-0 items-center justify-center gap-2.5 rounded-sm border border-border bg-card text-[13px] text-muted-foreground hover:border-border-strong disabled:cursor-default sm:ml-0 sm:w-full sm:max-w-130 sm:justify-start sm:px-3"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="sr-only truncate sm:not-sr-only">Search titles and document content…</span>
        <kbd className="ml-auto hidden font-mono text-[11px] sm:block">{modKeyLabel}K</kbd>
      </button>
      <span className="hidden flex-1 sm:block" />
      {user && (
        <CommandPalette
          open={searching}
          onOpenChange={setSearching}
          userId={user.id}
          isAdmin={user.isAdmin}
          onNewDocument={() => setCreating(true)}
        />
      )}
      {user && (
        <NewDocumentDialog
          open={creating}
          onOpenChange={setCreating}
          userId={user.id}
          defaultCollectionId={currentCollectionId}
        />
      )}
      {user && <NotificationBell />}
      <UserMenu user={user} />
    </header>
  );
}
