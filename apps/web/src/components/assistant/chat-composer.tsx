import type { Section } from "@jangka/shared/document";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { modKeyLabel } from "@/lib/keyboard";
import { cn } from "@/lib/utils";

type ChatComposerProps = {
  sections: Section[];
  value: string;
  onChange: (value: string) => void;
  running: boolean;
  placeholder: string;
  /** Room for a first description instead of one line. */
  tall?: boolean;
  focusOnOpen?: boolean;
  /** One line above the input: what is ready, what is missing. */
  summary?: ReactNode;
  /** Buttons beside Send. */
  actions?: ReactNode;
  sendIsPrimary: boolean;
  onSend: (message: string) => void;
  onStop: () => void;
};

/** Text after the last "@" up to the caret, when it looks like a mention being typed. */
function mentionQuery(text: string, caret: number): string | null {
  const match = /@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  return match ? (match[1] ?? "") : null;
}

/** Composer with `@` section mentions; ⌘↵ sends, Esc stops a running generation. */
export function ChatComposer({
  sections,
  value,
  onChange,
  running,
  placeholder,
  tall = false,
  focusOnOpen = false,
  summary,
  actions,
  sendIsPrimary,
  onSend,
  onStop,
}: ChatComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [highlight, setHighlight] = useState(0);
  const query = mentionQuery(value, caret);
  const suggestions =
    query === null
      ? []
      : sections.filter((s) => s.title.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);

  useEffect(() => {
    if (focusOnOpen) input.current?.focus();
  }, [focusOnOpen]);

  function insert(title: string) {
    const before = value.slice(0, caret).replace(/@[^@\n]*$/, `@${title} `);
    const next = before + value.slice(caret);
    onChange(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(before.length, before.length);
      setCaret(before.length);
    });
  }

  function submit() {
    if (running || value.trim() === "") return;
    onSend(value.trim());
    onChange("");
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (suggestions.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setHighlight((h) => (h + step + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.metaKey && !event.ctrlKey)) {
        event.preventDefault();
        const choice = suggestions[highlight] ?? suggestions[0];
        if (choice) insert(choice.title);
        return;
      }
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
    if (event.key === "Escape" && running) {
      event.preventDefault();
      onStop();
    }
  }

  return (
    <div className="relative rounded-[10px] border border-border-strong bg-card shadow-float focus-within:border-primary">
      {suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Sections"
          className="absolute inset-x-0 bottom-full z-10 mb-1 flex flex-col rounded-md border border-border bg-popover py-1 text-[13px] shadow-float"
        >
          {suggestions.map((s, i) => (
            <button
              key={s.key}
              type="button"
              role="option"
              aria-selected={i === highlight}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(s.title)}
              className={cn(
                "w-full px-3 py-1.5 text-left hover:bg-secondary",
                i === highlight && "bg-secondary",
              )}
            >
              {s.title}
            </button>
          ))}
        </div>
      )}
      {summary && (
        <p className="px-4 pt-3 text-[13px] text-muted-foreground" role="status">
          {summary}
        </p>
      )}
      <textarea
        ref={input}
        aria-label="Message the assistant"
        value={value}
        rows={tall ? 4 : 1}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setHighlight(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        className={cn(
          "field-sizing-content block max-h-60 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-base leading-normal outline-none placeholder:text-muted-foreground",
          tall && "min-h-28",
        )}
      />
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 pt-1 pb-3">
        <span className="mr-auto hidden pl-1 text-[13px] text-muted-foreground sm:inline">
          {modKeyLabel}↵ to send
        </span>
        {!running && actions}
        {running ? (
          <Button variant="outline" onClick={onStop}>
            Stop
          </Button>
        ) : (
          <Button
            variant={sendIsPrimary ? "default" : "outline"}
            onClick={submit}
            disabled={value.trim() === ""}
          >
            Send
          </Button>
        )}
      </div>
    </div>
  );
}
