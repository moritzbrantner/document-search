import { nodeText, parseHtmlTree, type HtmlNode } from "./htmlTree";
import { computeTextStats } from "./textSegmentation";
import type { ExtractedDocument, ExtractedParagraph, HtmlDocumentInput } from "./types";

const BLOCK_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "blockquote",
  "figcaption",
  "td",
  "th",
  "pre",
]);

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const REMOVED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "canvas",
  "iframe",
]);

export function extractHtmlDocument(input: HtmlDocumentInput): ExtractedDocument {
  const id = input.id ?? createDocumentId(input);
  const parsed = parseHtml(input.html);
  const title =
    normalizeWhitespace(input.title ?? "") ||
    parsed.title ||
    parsed.firstH1 ||
    input.sourceUri ||
    id;

  const paragraphs = parsed.blocks.map<ExtractedParagraph>((block, ordinal) => ({
    id: `${id}:p${ordinal}`,
    documentId: id,
    ordinal,
    text: block.text,
    sourceSelector: block.selector,
    headingPath: block.headingPath,
  }));
  const text = paragraphs.map((paragraph) => paragraph.text).join("\n\n");

  return {
    id,
    title,
    sourceUri: input.sourceUri,
    html: input.html,
    text,
    paragraphs,
    importedAt: input.importedAt,
    ...(input.original ? { original: input.original } : {}),
    stats: computeTextStats(text),
  };
}

type ActiveHeading = { level: number; text: string };

type ParsedBlock = {
  text: string;
  selector?: string;
  headingPath: string[];
};

type ParsedHtml = {
  title: string;
  firstH1: string;
  blocks: ParsedBlock[];
};

function parseHtml(html: string): ParsedHtml {
  if (typeof DOMParser !== "undefined") {
    return parseWithDomParser(html);
  }
  return parseWithFallbackTree(html);
}

function parseWithDomParser(html: string): ParsedHtml {
  const document = new DOMParser().parseFromString(html, "text/html");
  for (const selector of REMOVED_TAGS) {
    document.querySelectorAll(selector).forEach((node) => node.remove());
  }

  const title = normalizeWhitespace(document.querySelector("title")?.textContent ?? "");
  const firstH1 = normalizeWhitespace(document.querySelector("h1")?.textContent ?? "");
  const blocks: ParsedBlock[] = [];
  const headings: ActiveHeading[] = [];
  const root = document.body ?? document.documentElement;

  for (const element of Array.from(root.querySelectorAll(Array.from(BLOCK_TAGS).join(",")))) {
    const tagName = element.tagName.toLowerCase();
    if (!isLeafBlockElement(element)) {
      continue;
    }

    const text = normalizeWhitespace(element.textContent ?? "");
    if (!text) {
      continue;
    }

    if (HEADING_TAGS.has(tagName)) {
      updateHeadingPath(headings, tagName, text);
    }

    blocks.push({
      text,
      selector: createSelector(element),
      headingPath: headings.map(({ text }) => text),
    });
  }

  return { title, firstH1, blocks };
}

function isLeafBlockElement(element: Element): boolean {
  return !Array.from(element.children).some((child) => {
    const tagName = child.tagName.toLowerCase();
    return BLOCK_TAGS.has(tagName) || child.querySelector(Array.from(BLOCK_TAGS).join(","));
  });
}

function createSelector(element: Element): string {
  const parts: string[] = [];
  let current: Element | null = element;

  while (current && current.tagName.toLowerCase() !== "body" && parts.length < 4) {
    const tagName = current.tagName.toLowerCase();
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter(
          (child) => child.tagName === current?.tagName,
        )
      : [];
    const suffix = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : "";
    parts.unshift(`${tagName}${suffix}`);
    current = current.parentElement;
  }

  return parts.join(" > ");
}

function parseWithFallbackTree(html: string): ParsedHtml {
  const root = parseHtmlTree(html);
  const title = normalizeWhitespace(findFirstText(root, "title"));
  const firstH1 = normalizeWhitespace(findFirstText(root, "h1"));
  const blocks: ParsedBlock[] = [];
  const headings: ActiveHeading[] = [];

  walkFallbackBlocks(root, headings, blocks);
  return { title, firstH1, blocks };
}

function walkFallbackBlocks(
  node: HtmlNode,
  headings: ActiveHeading[],
  blocks: ParsedBlock[],
): void {
  if (BLOCK_TAGS.has(node.tagName) && !hasDescendantBlock(node)) {
    const text = normalizeWhitespace(nodeText(node, REMOVED_TAGS));
    if (text) {
      if (HEADING_TAGS.has(node.tagName)) {
        updateHeadingPath(headings, node.tagName, text);
      }
      blocks.push({
        text,
        selector: node.tagName,
        headingPath: headings.map(({ text }) => text),
      });
    }
    return;
  }

  for (const child of contentElements(node)) {
    walkFallbackBlocks(child, headings, blocks);
  }
}

function hasDescendantBlock(node: HtmlNode): boolean {
  return contentElements(node).some(
    (child) => BLOCK_TAGS.has(child.tagName) || hasDescendantBlock(child),
  );
}

function findFirstText(node: HtmlNode, tagName: string): string {
  if (node.tagName === tagName) {
    return nodeText(node, REMOVED_TAGS);
  }
  for (const child of contentElements(node)) {
    const value = findFirstText(child, tagName);
    if (value) {
      return value;
    }
  }
  return "";
}

/** Child elements without the removed (non-content) ones. */
function contentElements(node: HtmlNode): HtmlNode[] {
  return node.children.filter(
    (child): child is HtmlNode => typeof child !== "string" && !REMOVED_TAGS.has(child.tagName),
  );
}

function updateHeadingPath(headings: ActiveHeading[], tagName: string, text: string): void {
  const level = Number(tagName.slice(1));
  // Retain actual ancestor levels so skipped HTML levels need no empty path entries.
  while (headings.length > 0 && headings[headings.length - 1]!.level >= level) {
    headings.pop();
  }
  headings.push({ level, text });
}

export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function createDocumentId(input: HtmlDocumentInput): string {
  // Files uploaded together share their import time and may share their name, so the content
  // has to count; two 32-bit hashes keep unrelated documents from overwriting each other.
  const source = `${input.sourceUri ?? ""}:${input.importedAt}:${input.html}`;
  let first = 0;
  let second = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    const codeUnit = source.charCodeAt(index);
    first = (Math.imul(first, 31) + codeUnit) >>> 0;
    second = Math.imul(second ^ codeUnit, 0x01000193) >>> 0;
  }
  return `doc-${first.toString(36)}-${second.toString(36)}`;
}
