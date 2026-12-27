import { type RefObject, useEffect, useState } from "react";
import { sectionAnchor } from "./documents";

/** How far below the top of the view a heading counts as being read. */
const READING_OFFSET_PX = 120;

/** The key of the section at the top of the scrolling document. */
export function useCurrentSection(
  scroller: RefObject<HTMLElement | null>,
  keys: string[],
  enabled: boolean,
): string | null {
  const [current, setCurrent] = useState<string | null>(null);
  const joined = keys.join(" ");

  useEffect(() => {
    const element = scroller.current;
    if (!enabled || !element) return;
    const sectionKeys = joined.split(" ");
    let frame = 0;

    function update() {
      const line = (element?.getBoundingClientRect().top ?? 0) + READING_OFFSET_PX;
      const reached = sectionKeys.findLast((key) => {
        const heading = document.getElementById(sectionAnchor(key));
        return heading !== null && heading.getBoundingClientRect().top <= line;
      });
      setCurrent(reached ?? sectionKeys[0] ?? null);
    }
    function onScroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }

    onScroll();
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", onScroll);
    };
  }, [scroller, joined, enabled]);

  return enabled ? current : null;
}
