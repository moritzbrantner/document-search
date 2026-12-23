// A small HTML tree builder for environments without `DOMParser` (the Bun filesystem corpus).
// It covers what text extraction needs from the HTML parsing rules: raw-text elements, void
// elements, omitted end tags, quoted attribute values and character references.

/** An element with its child elements and decoded text runs in document order. */
export type HtmlNode = {
  tagName: string;
  children: (HtmlNode | string)[];
};

/** Elements without content; they never have an end tag. */
const VOID_TAGS = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
/** Elements whose content is not markup; everything up to the matching end tag is raw. */
const RAW_TEXT_TAGS = new Set("iframe noembed noframes script style textarea title xmp".split(" "));
/** The raw-text elements whose content is still readable text. */
const ESCAPABLE_RAW_TEXT_TAGS = new Set(["textarea", "title"]);

/** Elements that are part of a line of text and do not separate words. */
const INLINE_TAGS = new Set(
  (
    "a abbr acronym b bdi bdo big cite code data del dfn em font i img ins kbd label mark q s " +
    "samp small span strike strong sub sup time tt u var wbr"
  ).split(" "),
);

/** Start tags that end an open paragraph. */
const PARAGRAPH_ENDING_TAGS = new Set(
  (
    "address article aside blockquote center details dialog dir div dl fieldset figcaption " +
    "figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search " +
    "section table ul"
  ).split(" "),
);
const SCOPE_TAGS = ["table", "td", "th", "caption", "button", "object", "template"];

type ImpliedEnd = { ends: Set<string>; within: Set<string> };

const PARAGRAPH_END: ImpliedEnd = { ends: new Set(["p"]), within: new Set(SCOPE_TAGS) };
const LIST_ITEM_END: ImpliedEnd = {
  ends: new Set(["li"]),
  within: new Set([...SCOPE_TAGS, "ol", "ul", "menu", "dir"]),
};
const CELL_END: ImpliedEnd = { ends: new Set(["td", "th"]), within: new Set(["table"]) };
const CELL_ENDING_TAGS = new Set(["td", "th", "tr", "tbody", "thead", "tfoot"]);

export function parseHtmlTree(html: string): HtmlNode {
  const root: HtmlNode = { tagName: "root", children: [] };
  const stack: HtmlNode[] = [root];
  const append = (child: HtmlNode | string) => stack.at(-1)!.children.push(child);
  let position = 0;

  while (position < html.length) {
    const open = html.indexOf("<", position);
    if (open !== position) {
      const end = open < 0 ? html.length : open;
      append(decodeCharacterReferences(html.slice(position, end)));
      position = end;
      continue;
    }
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      position = end < 0 ? html.length : end + 3;
      continue;
    }

    const tagName = /^<\/?([a-z][^\s/>]*)/i.exec(html.slice(open, open + 64))?.[1]?.toLowerCase();
    if (tagName === undefined) {
      if (/^<[!?/]/.test(html.slice(open, open + 2))) {
        // A doctype, processing instruction or malformed end tag.
        const end = html.indexOf(">", open);
        position = end < 0 ? html.length : end + 1;
      } else {
        append("<");
        position = open + 1;
      }
      continue;
    }

    const tagEnd = findTagEnd(html, open);
    if (tagEnd < 0) {
      break;
    }
    position = tagEnd + 1;
    if (html[open + 1] === "/") {
      closeElement(stack, tagName);
      continue;
    }

    closeImpliedEnds(stack, tagName);
    const node: HtmlNode = { tagName, children: [] };
    append(node);
    if (VOID_TAGS.has(tagName) || html[tagEnd - 1] === "/") {
      continue;
    }
    if (RAW_TEXT_TAGS.has(tagName)) {
      const endTag = new RegExp(`</${tagName}(?=[\\s/>])`, "gi");
      endTag.lastIndex = position;
      const end = endTag.exec(html)?.index ?? html.length;
      if (ESCAPABLE_RAW_TEXT_TAGS.has(tagName)) {
        node.children.push(decodeCharacterReferences(html.slice(position, end)));
      }
      const close = html.indexOf(">", end);
      position = close < 0 ? html.length : close + 1;
      continue;
    }
    stack.push(node);
  }
  return root;
}

/** Text of a node in document order; only non-inline elements separate words. */
export function nodeText(node: HtmlNode, ignored: ReadonlySet<string>): string {
  return node.children
    .map((child) => {
      if (typeof child === "string") {
        return child;
      }
      if (ignored.has(child.tagName)) {
        return "";
      }
      const text = nodeText(child, ignored);
      return INLINE_TAGS.has(child.tagName) ? text : ` ${text} `;
    })
    .join("");
}

/** Index of the `>` that ends the tag at `start`, skipping quoted attribute values, or -1. */
function findTagEnd(html: string, start: number): number {
  let afterEquals = false;
  for (let index = start + 1; index < html.length; index += 1) {
    const character = html[index]!;
    if (character === ">") {
      return index;
    }
    if (afterEquals && (character === '"' || character === "'")) {
      const close = html.indexOf(character, index + 1);
      if (close < 0) {
        return html.indexOf(">", index);
      }
      index = close;
    }
    afterEquals = character === "=" || (afterEquals && /\s/.test(character));
  }
  return -1;
}

function closeElement(stack: HtmlNode[], tagName: string): void {
  for (let index = stack.length - 1; index > 0; index -= 1) {
    const open = stack[index]!.tagName;
    if (open === tagName) {
      stack.splice(index);
      return;
    }
    // A misnested `</b>` ends the formatting, not the paragraph opened inside it.
    if (INLINE_TAGS.has(tagName) && !INLINE_TAGS.has(open)) {
      return;
    }
  }
}

function closeImpliedEnds(stack: HtmlNode[], tagName: string): void {
  if (PARAGRAPH_ENDING_TAGS.has(tagName) || tagName === "li") {
    closeImplied(stack, PARAGRAPH_END);
  }
  if (tagName === "li") {
    closeImplied(stack, LIST_ITEM_END);
  } else if (CELL_ENDING_TAGS.has(tagName)) {
    closeImplied(stack, CELL_END);
  }
}

function closeImplied(stack: HtmlNode[], { ends, within }: ImpliedEnd): void {
  for (let index = stack.length - 1; index > 0; index -= 1) {
    const open = stack[index]!.tagName;
    if (ends.has(open)) {
      stack.splice(index);
      return;
    }
    if (within.has(open)) {
      return;
    }
  }
}

/** Named references of U+00A0 to U+00FF in code point order. */
const LATIN_1_NAMES =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
  "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
  "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
/** The other HTML 4 references used in running text, as name/character pairs. */
const OTHER_NAMES =
  'amp & AMP & lt < LT < gt > GT > quot " QUOT " apos \' ' +
  "OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ " +
  "ndash – mdash — lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † Dagger ‡ bull • " +
  "hellip … permil ‰ prime ′ Prime ″ lsaquo ‹ rsaquo › euro € trade ™ larr ← uarr ↑ rarr → " +
  "darr ↓ harr ↔ minus − le ≤ ge ≥ ne ≠ asymp ≈ infin ∞ sum ∑ radic √ part ∂ " +
  "Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ " +
  "Nu Ν Xi Ξ Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω " +
  "alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ " +
  "nu ν xi ξ omicron ο pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω";

const NAMED_REFERENCES = new Map<string, string>([
  ["ensp", " "],
  ["emsp", " "],
  ["thinsp", " "],
  ["zwnj", "‌"],
  ["zwj", "‍"],
  ...LATIN_1_NAMES.split(" ").map((name, index): [string, string] => [
    name,
    String.fromCharCode(0xa0 + index),
  ]),
  ...Array.from(OTHER_NAMES.matchAll(/(\S+) (\S+)/g), (match): [string, string] => [
    match[1]!,
    match[2]!,
  ]),
]);

function decodeCharacterReferences(text: string): string {
  return text.replace(
    /&(?:#(\d+);?|#x([\da-f]+);?|([a-z][a-z\d]*);)/gi,
    (reference, decimal?: string, hexadecimal?: string, name?: string) => {
      if (name !== undefined) {
        return NAMED_REFERENCES.get(name) ?? reference;
      }
      return decodeCodePoint(
        decimal === undefined ? Number.parseInt(hexadecimal!, 16) : Number.parseInt(decimal, 10),
      );
    },
  );
}

function decodeCodePoint(codePoint: number): string {
  if (codePoint >= 0x80 && codePoint <= 0x9f) {
    // HTML reads these as Windows-1252 bytes, e.g. `&#150;` as an en dash.
    return new TextDecoder("windows-1252").decode(Uint8Array.of(codePoint));
  }
  const valid =
    codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff);
  return valid ? String.fromCodePoint(codePoint) : "�";
}
