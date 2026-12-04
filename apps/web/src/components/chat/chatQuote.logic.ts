import type { Element, ElementContent } from "hast";

// Fork-only quote actions (copy, Publish, Shorter) in assistant messages; see CUSTOM_DEVELOPMENT.md.

export const QUOTE_PUBLISH_MESSAGE = "Publícalo tal cual.";
export const QUOTE_SHORTER_MESSAGE = "Hazlo más breve.";

const BLOCK_TAGS = new Set([
  "p",
  "ul",
  "ol",
  "pre",
  "blockquote",
  "table",
  "hr",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

function inlineText(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element") return "";
  if (node.tagName === "br") return "\n";
  return node.children.map(inlineText).join("");
}

function blocksText(children: ReadonlyArray<ElementContent>): string {
  const blocks: string[] = [];
  let inline = "";
  const flush = () => {
    if (inline.trim()) blocks.push(inline.trim());
    inline = "";
  };
  for (const child of children) {
    if (child.type === "element" && BLOCK_TAGS.has(child.tagName)) {
      flush();
      blocks.push(blockText(child));
    } else {
      inline += inlineText(child);
    }
  }
  flush();
  return blocks.filter(Boolean).join("\n\n");
}

function blockText(node: Element): string {
  if (node.tagName === "ul" || node.tagName === "ol") {
    const start = Number(node.properties.start ?? 1);
    return node.children
      .filter((child): child is Element => child.type === "element" && child.tagName === "li")
      .map((item, index) => {
        const marker = node.tagName === "ol" ? `${start + index}. ` : "- ";
        return marker + blocksText(item.children).replace(/\n/g, "\n  ");
      })
      .join("\n");
  }
  if (node.tagName === "hr") return "---";
  if (node.tagName === "pre") return inlineText(node).replace(/\n$/, "");
  return node.tagName === "blockquote" ? blocksText(node.children) : inlineText(node).trim();
}

/** A blockquote as plain text, ready to paste into a ticket or chat. */
export function blockquotePlainText(node: Element | undefined): string {
  return node ? blocksText(node.children) : "";
}

interface TimelineMessageRow {
  readonly kind: string;
  readonly message?: { readonly id: string; readonly role: string };
}

/** The newest assistant message: the only one whose quotes offer Publish and Shorter. */
export function latestAssistantMessageId(rows: ReadonlyArray<TimelineMessageRow>): string | null {
  for (let index = rows.length - 1; index >= 0; index--) {
    const row = rows[index];
    if (row?.kind === "message" && row.message?.role === "assistant") return row.message.id;
  }
  return null;
}
