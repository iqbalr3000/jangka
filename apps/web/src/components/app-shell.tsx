import { useRouterState } from "@tanstack/react-router";
import { Dialog } from "radix-ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { isEditableTarget } from "@/lib/keyboard";
import { usePersistentState } from "@/lib/persistent-state";
import { useMediaQuery } from "@/lib/use-media-query";
import { AppSidebar, type ShellSection } from "./app-sidebar";
import { ConnectionBanner } from "./connection-banner";
import type { ShellUser } from "./shell-types";
import { TopBar } from "./top-bar";

const sidebarStates = ["expanded", "collapsed"] as const;

type AppShellProps = {
  user?: ShellUser;
  section?: ShellSection;
  children: ReactNode;
};

export function AppShell({ user, section = "documents", children }: AppShellProps) {
  const [sidebar, setSidebar] = usePersistentState("jangka.sidebar", sidebarStates, "expanded");
  // Below 1024 px the sidebar starts collapsed without touching the saved preference.
  const narrow = useMediaQuery("(max-width: 1023px)");
  const [narrowExpanded, setNarrowExpanded] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [drawer, setDrawer] = useState(false);
  const [shownPath, setShownPath] = useState(pathname);
  // Any navigation closes the drawer, Back included.
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setDrawer(false);
  }
  const collapsed = narrow ? !narrowExpanded : sidebar === "collapsed";
  const toggle = useCallback(() => {
    if (narrow) setNarrowExpanded(collapsed);
    else setSidebar(collapsed ? "expanded" : "collapsed");
  }, [narrow, collapsed, setSidebar]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "b" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggle]);

  return (
    <div className="flex h-dvh flex-col bg-secondary text-foreground">
      <TopBar user={user} onOpenMenu={() => setDrawer(true)} />
      <ConnectionBanner />
      <div className="flex min-h-0 flex-1">
        <AppSidebar
          section={section}
          collapsed={collapsed}
          onToggle={toggle}
          className="hidden md:flex"
        />
        <main className="mx-2 mb-2 min-w-0 flex-1 overflow-hidden rounded-[10px] border border-border bg-card md:ml-0">
          {children}
        </main>
      </div>

      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 md:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            // The link of the page already shown changes no path.
            onClick={(event) => {
              if (event.target instanceof Element && event.target.closest("a")) setDrawer(false);
            }}
            className="fixed inset-y-0 left-0 z-50 flex shadow-float outline-none md:hidden"
          >
            <Dialog.Title className="sr-only">Navigation</Dialog.Title>
            <AppSidebar section={section} collapsed={false} className="flex bg-secondary pt-3" />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
