import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowLeft,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Folder,
  House,
  type LucideIcon,
  Plus,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { adminLinks } from "@/lib/admin-links";
import { collectionTreeQuery, ROOT_ID, ROOT_NAME } from "@/lib/collections";
import { modKeyLabel } from "@/lib/keyboard";
import { activeRowClass } from "@/lib/nav";
import { badgeCount } from "@/lib/notifications";
import { myReviewsQuery } from "@/lib/reviewers";
import { useOpenDocument } from "@/lib/use-open-document";
import { cn } from "@/lib/utils";
import { CollectionTree } from "./collection-tree";
import {
  CollectionNameDialog,
  type CollectionNameTarget,
} from "./collections/collection-name-dialog";

export type ShellSection = "documents" | "admin";

type AppSidebarProps = {
  section: ShellSection;
  collapsed: boolean;
  /** Left out in the drawer, which has nothing to collapse. */
  onToggle?: () => void;
  className?: string;
};

const navItemClass =
  "group flex h-8.5 shrink-0 items-center gap-2.5 rounded-md px-2.5 hover:bg-surface-hover";
const active = { className: activeRowClass };

const sectionLabelClass = "text-xs font-semibold text-muted-foreground";

function NavIcon({ icon: Icon }: { icon: LucideIcon }) {
  return <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />;
}

function DocumentsNav({ collapsed }: { collapsed: boolean }) {
  const tree = useQuery(collectionTreeQuery);
  const pending = useQuery(myReviewsQuery).data?.items.length ?? 0;
  const openDocument = useOpenDocument();
  const [creating, setCreating] = useState<CollectionNameTarget | null>(null);

  return (
    <>
      <div className="flex flex-col gap-0.5 px-2 pt-2">
        <Link
          to="/"
          activeOptions={{ exact: true }}
          activeProps={active}
          className={navItemClass}
          title={collapsed ? "Home" : undefined}
        >
          <NavIcon icon={House} />
          {!collapsed && "Home"}
        </Link>
        <Link
          to="/reviews"
          activeProps={active}
          className={navItemClass}
          title={collapsed ? `Reviews${pending ? ` (${pending})` : ""}` : undefined}
          aria-label={pending ? `Reviews, ${pending} waiting` : "Reviews"}
        >
          <NavIcon icon={ClipboardList} />
          {!collapsed && (
            <>
              <span className="flex-1">Reviews</span>
              {pending > 0 && (
                <span className="text-xs font-semibold text-primary">{badgeCount(pending)}</span>
              )}
            </>
          )}
        </Link>
        <Link
          to="/personal"
          activeProps={active}
          className={cn(navItemClass, openDocument?.inPersonalTree && activeRowClass)}
          title={collapsed ? "Personal" : undefined}
        >
          <NavIcon icon={UserRound} />
          {!collapsed && "Personal"}
        </Link>
      </div>
      {!collapsed && (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto pb-3">
          <div className="flex items-center justify-between py-1.5 pt-5 pr-3 pl-4.5">
            <span className={sectionLabelClass}>Collections</span>
            {tree.data?.rootLevel === "edit" && (
              <button
                type="button"
                aria-label="New collection"
                title="New collection"
                onClick={() =>
                  setCreating({ kind: "create", parentId: null, parentName: ROOT_NAME })
                }
                className="flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-hover"
              >
                <Plus className="size-3.5" />
              </button>
            )}
          </div>
          {tree.data && tree.data.rootLevel !== "none" && (
            <div className="px-2">
              <Link
                to="/c/$collectionId"
                params={{ collectionId: ROOT_ID }}
                activeProps={active}
                className={cn(
                  navItemClass,
                  "gap-1.5 pl-6",
                  openDocument?.collectionId === null && activeRowClass,
                )}
              >
                <NavIcon icon={Folder} />
                {ROOT_NAME}
              </Link>
            </div>
          )}
          {tree.data && (
            <CollectionTree
              items={tree.data.items}
              openCollectionId={openDocument?.collectionId ?? null}
            />
          )}
          <div className="px-2 pt-3">
            <Link to="/archived" activeProps={active} className={navItemClass}>
              <NavIcon icon={Archive} />
              Archived
            </Link>
          </div>
          <CollectionNameDialog target={creating} onClose={() => setCreating(null)} />
        </div>
      )}
    </>
  );
}

function AdminNav({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex flex-col gap-0.5 px-2 pt-2">
      <Link
        to="/"
        className={navItemClass}
        title={collapsed ? "Back to documents" : undefined}
        aria-label="Back to documents"
      >
        <NavIcon icon={ArrowLeft} />
        {!collapsed && "Back to documents"}
      </Link>
      {!collapsed && <span className={cn(sectionLabelClass, "px-2.5 pt-4 pb-1")}>Admin</span>}
      {adminLinks.map((link) => (
        <Link
          key={link.to}
          to={link.to}
          activeProps={active}
          className={navItemClass}
          title={collapsed ? link.label : undefined}
          aria-label={link.label}
        >
          <NavIcon icon={link.icon} />
          {!collapsed && link.label}
        </Link>
      ))}
    </div>
  );
}

export function AppSidebar({ section, collapsed, onToggle, className }: AppSidebarProps) {
  return (
    <nav
      aria-label={section === "admin" ? "Admin" : "Main"}
      className={cn(
        "shrink-0 flex-col text-[13px]",
        collapsed ? "w-14 items-stretch" : "w-64",
        className,
      )}
    >
      {section === "admin" ? (
        <AdminNav collapsed={collapsed} />
      ) : (
        <DocumentsNav collapsed={collapsed} />
      )}
      <div className={cn((section === "admin" || collapsed) && "flex-1")} />
      {onToggle && (
        <div className="p-2">
          <button
            type="button"
            onClick={onToggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-surface-hover"
          >
            {collapsed ? (
              <ChevronsRight className="size-3.5" aria-hidden />
            ) : (
              <>
                <span className="flex items-center gap-1">
                  <ChevronsLeft className="size-3.5" aria-hidden />
                  Collapse
                </span>
                <kbd className="font-mono text-[11px]">{modKeyLabel}B</kbd>
              </>
            )}
          </button>
        </div>
      )}
    </nav>
  );
}
