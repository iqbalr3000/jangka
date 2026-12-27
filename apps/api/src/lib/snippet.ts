const TABLE_HEAD = /^[^\n]*\|\s*\n?\s*\|?(?:\s*:?-{3,}:?\s*\|)+/;
const TABLE_RULE = /\|?(?:\s*:?-{3,}:?\s*\|)+/g;
const DIAGRAM_HEAD =
  /(?:```)?\bmermaid\s+(?:flowchart|graph|erDiagram|sequenceDiagram|stateDiagram(?:-v2)?)(?:\s+(?:TB|TD|BT|LR|RL)\b)?/g;
const ENTITY_LINK = /\s*[|}][|o](?:--|\.\.)[|o][|{]\s*/g;
// Only links with an arrowhead: a bare `--` or `==` is a command flag or a comparison in prose.
const ARROW_LINK = /\s*<?(?:-{1,3}|-\.+-|={2,3})>{1,2}(?:\s*\|[^|\n]*\|)?\s*/g;
const MARKDOWN_MARKS = /```\w*|\*\*|^#+\s+/gm;

/** A search headline of stored markdown as plain words; the highlight markers are kept. */
export function readableSnippet(headline: string): string {
  return headline
    .replace(TABLE_HEAD, "")
    .replace(TABLE_RULE, "")
    .replace(DIAGRAM_HEAD, "")
    .replace(ENTITY_LINK, " → ")
    .replace(ARROW_LINK, " → ")
    .replace(MARKDOWN_MARKS, "")
    .replace(/(?:\s*\|\s*)+/g, " · ")
    .replace(/\s+/g, " ")
    .replace(/^[\s·→]+|[\s·→]+$/g, "");
}
