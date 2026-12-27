# Spec — UX refresh

Status: building since 2026-12-27, together with `rc2-fixes`. Phase 4 item, before 1.0.
Builds on `document`, `assistant`, `editor-chat-polish`, `chat-updates`, `assigned-reviewers`, `search`,
`collection-pagination`. Supersedes DESIGN §5 (shell), §6.2, §6.3 and the layout parts of §10.

## Goal

Make the path from a rough idea to a reviewable draft obvious and short. The assistant's questions come first, the
state of every section stays visible, and each action sits where the user is already working. The look stays Jangka's
(same tokens, fonts and type scale) with far fewer lines. The block editor, content format and export don't change.

## Principles

1. **Information needed while writing is never behind a click.** Desktop accordions add a cost per open and suit
   content people rarely need all of ([NN/g](https://www.nngroup.com/articles/accordions-on-desktop/)).
2. **Section navigation sits left of the document and marks the current section.** Right rails are easily overlooked
   ([NN/g](https://www.nngroup.com/articles/table-of-contents/)).
3. **An action sits next to the task it finishes** ([Fitts's law](https://lawsofux.com/fittss-law/)).
4. **One primary (blue) button per working area**, and it always says what will happen.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Model choice | Unchanged: admins pick one model for the instance | Jangka is for teams; cost and quality stay controlled |
| Look | "Sheet": header and sidebar share `--surface-2`; the page is one `--surface` sheet with a border and 10 px radius | Fewer divider lines, eyes go to the document |
| Header | On every page: wordmark, search, notifications, profile. No page actions | Search is for content, so it stays out of the sidebar; the profile belongs in the header |
| Page bar | One 52 px bar on every page: title left, page actions right, primary button last | Page-level actions are always in the same place |
| Sidebar | Same sidebar on every page, documents included; never swapped for the outline | Replacing it read as a missing menu |
| Sidebar content | Home, Reviews, Personal, then a collection tree that opens down to documents, then Archived | Jump straight to a document; a "Recent" list would repeat Home |
| Org block | Removed from the sidebar | One instance is one organization |
| New document | Chat first: one question, large composer. "Write it myself instead" opens the empty document | The interview is Jangka's strength and was hidden in a side panel |
| Section rail | Left of the document in every phase, always open, with what is missing under each section | Principles 1 and 2 |
| Draft button | In the composer, beside Send | It was ~770 px from Send, now ~110 px |
| Draft wording | "Draft N sections", only the ready ones; no "Draft anyway" | Forcing used to promise a draft and produce nothing |
| Assistant after drafting | Composer docked under the document; chat, history, trace and comments open from "Activity" | After drafting people read the document; its column grows from 620 to ~940 px at 1440 |
| Revise | Visible in the section actions instead of under `⋯` | It is the main AI action once a draft exists |
| Documents outside any collection | An "Our documents" row at the top of the tree opens the root list (`/c/root`) | Home no longer lists them |
| Draft from source | With a source, the start screen's primary button is "Draft from <title>", with the composer below it | The document it comes from already answers the question |
| Primary button | Draft → "Send for review"; in review → "Approve document" for editors, "Approve" / "Request changes" for assigned reviewers; approved → "Export". Hidden until something is written | One next step per status. Two labels, because an editor can also be a reviewer |
| Who can see a new document | "Only you and admins can see it", "Only its owner and admins can see it" or "People with access to <collection> can see it" | Admins can open every collection, so "Only you" would be false |
| Recent documents | The most recently updated documents the user can view, by anyone | "Opened by me" would need new tracking |
| "Needs…" note | Cleared by any other write to the section | It described the text before the edit |

## Flow

```mermaid
flowchart TD
  N[New document] --> Q[One question, large composer]
  Q -->|Write it myself| E[Empty document in the editor]
  Q -->|first message| I[Interview: rail shows what is missing]
  I -->|reply| I
  I -->|Draft N sections| D[Drafting: progress and Stop replace the composer]
  D --> R[Document with docked composer]
  E --> R
  R -->|Revise or @section| P[Proposal inside the section: Accept / Discard]
  P --> R
  R -->|Send for review| V[In review]
```

## UI

### Shell — `app-shell.tsx`, `top-bar.tsx`, `app-sidebar.tsx`, `collection-tree.tsx`

- Header: wordmark, search button ("Search titles and document content…", opens the ⌘K palette), bell, user menu.
  `+ New` leaves the header; the `N` shortcut stays.
- New `PageBar` component: `lead` (back link, type badge), `title`, `meta`, `actions`. Every page uses it, admin
  pages included; admin content below the bar is not redesigned.
- Active sidebar row: a soft primary tint with primary text. One cue instead of box, bar and colour.
- Tree: expanding a collection lists sub-collections first, then its 5 most recently updated documents (type badge and
  title), then "Show all N" when there are more. Documents load on first expand from
  `GET /collections/:id/documents?limit=5`. Expanded ids keep using `jangka.tree.expanded`.
- Collapse to icons (⌘B) is unchanged. Below 768 px, where the sidebar is hidden today, a menu button opens it as a
  drawer that closes on navigation, on Esc and on a click outside.

### Home and lists — `routes/_app/index.tsx`, `collection-view.tsx`, `document-table.tsx`

- Home: "Recent documents" (8), "Waiting for your review" (hidden when empty), "Collections". Primary: New document.
- Home without own documents (none, or only the examples): three cards (BRD, PRD, TSD), each with a line on when to
  use it, opening the dialog with that type, plus a link to the Examples collection when it exists.
- One row layout for documents everywhere: type, title (on Home with its collection), status, "N of M" with a bar,
  updated.
- Collections, Personal and Reviews: page bar plus the same list. Rename, move and archive stay in `⋯`.
- New document dialog: the collection field says who will see the document.
- Search and ⌘K snippets show readable text: table pipes, separator rows and Mermaid syntax are stripped.

### Document — `routes/_app/d.$documentId.tsx`, `document-header.tsx`, `section-rail.tsx`, `assistant-dock.tsx`

- Page bar: back link, type badge, title, save state, status, reviewers, Activity, Export, `⋯`, primary. The title
  never shrinks below 120 px (it collapsed to 8 px at 1280): Export moves into `⋯` and Activity becomes an icon first,
  then the actions wrap under the title. The source link sits under the document's title instead of in the bar.
- During the interview the bar has only the title, "Write it myself" (once there are messages) and `⋯`. A document that
  left `draft` never opens in the interview, and clearing the last section doesn't bring it back during that visit.
- **Rail** (232 px), headed "N of M ready to draft", "Drafting i of N" or "N of M written". Each row has a status icon,
  the title and an optional note:
  - interview: "Needs: …" from the coverage note; "Optional, not covered" for optional sections;
  - drafting: "Drafting…"; queued sections have an outlined icon, not a filled one;
  - written: "Needs: …" for partial sections, "Incomplete" for ones the model didn't finish.
  - The ◇ marker for sections that expect a diagram is gone: the rail says what is missing in words.
  - Click: in the interview it puts "About <section>: " in the composer, unless the user typed something; later it scrolls to the section. The section
    being read is highlighted (`aria-current`).
- **Start**: "What problem should this PRD solve?", composer, "Write it myself instead". The composer has focus.
- **Interview**: messages in a 680 px column, composer docked at the bottom. A line in the composer sums up readiness.
  - Draft appears once one section is ready: outlined while required sections are missing, primary when none is.
    While the user types, Send is primary. It sends only the ready section keys to `POST /:id/draft`.
- **Drafting**: the composer becomes "Drafting <section> · i of N" with Stop in the same place; the view follows the
  section being written.
- **Written**: composer docked under the document. The latest reply shows above it, dismissible, with a link to the
  conversation. Proposals render inside their section with Accept and Discard (existing `ReviseProposal`). Update
  suggestions (`update-suggestions.tsx`) sit above the composer.
- Empty sections show their first `interviewHints` question as placeholder, and "Type '/' for commands" on focus.
- **Activity** opens the existing panel (Chat, History, Trace, Comments) at 360 px and remembers its state. Section
  actions and comment highlights open it on the right tab. ⌘. still toggles it.
- Section status in the document appears only when something needs attention: Empty, Needs more detail, Incomplete,
  Drafting, Queued.
- Coverage that fails is no longer silent: "Coverage couldn't be checked … Your messages are saved." with Try again,
  and for admins a link to AI settings.
- A section the model didn't finish says so, with "Draft again" and "Keep as is".
- When the document area is narrower than 768 px, sidebar and Activity excluded, the rail becomes a summary line that
  opens the list, because there is no room for a column.

### Accessibility

- `--status-empty` is no longer used for text (2.4:1); such text uses `--text-muted`. The icon colour becomes `#85807b`
  (light) and `#7b8596` (dark), above 3:1.
- A proposal's shortcuts (⌘↵ accept, Esc discard) work only while focus is inside it, so sending a message never
  accepts one, and discarding one never stops a running reply. It takes focus when it is ready, unless the user is
  typing somewhere.
- No page scrolls sideways from 360 px up (every page does at 390 px today). Page actions wrap under the title, and a
  wide table scrolls by itself.
- Rail and tree work by keyboard; proposals and the latest reply are announced politely.

## Data model

- Migration 0018: `document_sections.completeness_note text not null default ''` and
  `document_sections.cut_off boolean not null default false`, both set by a draft and reset by any other write.

## API

- `section` DTO gains `completenessNote`, `cutOff` and `question` (the section's first interview hint).
- The chat stream sends `coverage_failed` when the assessment fails, instead of only logging it.
- `POST /documents/:id/coverage` assesses the saved conversation again and returns the state; editors only, same rate
  limit as chat, audited as `assistant.coverage`. "Try again" needs it, because a new message would change the chat.
- `POST /documents/:id/draft` takes `onlyEmpty`: a section that has text when its turn comes is kept and sent back as
  `section_kept`. "Draft N sections", its Retry and Draft from source use it, so text someone wrote in the meantime is
  never replaced. Only Redraft and Draft again replace text. They send `replaceRevision`, the revision the
  editor shows (the page's data can be newer, because a refetch leaves open editors alone):
  a section that changed since is kept, also on Retry, and the page says so.
- `section_conflict` carries the current section, so the page shows the edit that was kept.
- `GET /reviews` items gain `completeness`, for the shared "N of M" bar.
- Snippets are cleaned on the server (`apps/api/src/lib/snippet.ts`).
- Home uses `GET /documents?limit=8`, `GET /reviews` and the collection tree.

## Tests

| Test | Proves | Level |
|---|---|---|
| Draft sends only ready keys; label and count match | The button does what it says | unit (web) |
| Button emphasis: missing required, ready, typing | Exactly one primary | unit (web) |
| Snippet cleaning: table, separator, Mermaid, plain text | Readable results, highlights kept | unit (api) |
| `completeness_note` stored by a draft, cleared by an edit | Rail notes aren't stale | integration |
| `coverage_failed` sent, reply still saved | The failure is visible, nothing is lost | integration |
| Interview → draft → revise → send for review | The main path end to end | e2e |
| No sideways scroll at 390, 768, 1280, measured in each page's own scroll area; title ≥ 120 px at 1280 | The audited layout bugs stay fixed | e2e |
| At 360, 390 and 430 px: a reviewer's verdict and a document with tables; at 360 px: the template editor's actions | Every primary action is in reach on a phone | e2e |
| ⌘↵ in the composer with an open proposal | Sending never accepts it; its own shortcut does | e2e |
| Redraft and its Retry with a newer revision | Text written since is kept | integration, unit (web) |
| Sidebar on every page; tree opens a document; drawer on small screens | Navigation is always there | e2e |

Existing e2e specs that use `+ New`, `Draft all`, "Our documents", "COVERAGE" or the Assistant panel are updated for the
new wording and layout; what they prove stays the same. Look and feel are tested by hand by Iqbal.

## Acceptance

1. A new user gets from Home to a drafted PRD without opening a panel, menu or accordion.
2. Every test above passes, with `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e`.
3. Light and dark checked at 390, 768, 1280 and 1440 px.
4. Two or three teammates each write one PRD; what blocks them is fixed or listed before 1.0.

## Out of scope

- Per-user or per-document model choice (admins decide).
- Redesign of admin page content, and of the History, Trace and Comments panels.
- Changes to the block editor, content format and export.
- Audit fixes to the LLM adapters and PDF export: see [rc2-fixes](spec-rc2-fixes.md).
