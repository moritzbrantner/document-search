import { expect, test } from "bun:test";

import { extractHtmlDocument } from "../domain/htmlExtraction";

test("HTML extraction removes non-content nodes", () => {
  const document = extractHtmlDocument({
    html: `
      <html>
        <head><title>Hidden Test</title><style>p { color: red; }</style></head>
        <body>
          <script>secret()</script>
          <template>Template copy</template>
          <p>Visible copy</p>
        </body>
      </html>
    `,
    importedAt: "2026-06-13T00:00:00.000Z",
  });

  expect(document.title).toBe("Hidden Test");
  expect(document.text).toContain("Visible copy");
  expect(document.text).not.toContain("secret");
  expect(document.text).not.toContain("Template copy");
});

test("HTML extraction keeps headings, paragraphs, list items, table cells, and blockquotes", () => {
  const document = extractHtmlDocument({
    html: `
      <h1>Climate Report</h1>
      <p>Policy details.</p>
      <ul><li>Funding line.</li></ul>
      <table><tr><th>Region</th><td>North</td></tr></table>
      <blockquote>Quoted evidence.</blockquote>
    `,
    importedAt: "2026-06-13T00:00:00.000Z",
  });

  expect(document.paragraphs.map((paragraph) => paragraph.text)).toEqual([
    "Climate Report",
    "Policy details.",
    "Funding line.",
    "Region",
    "North",
    "Quoted evidence.",
  ]);
  expect(document.paragraphs[1]?.headingPath).toEqual(["Climate Report"]);
});

test("HTML extraction avoids duplicated nested block text", () => {
  const document = extractHtmlDocument({
    html: "<article><blockquote><p>Nested quotation.</p></blockquote><p>Separate paragraph.</p></article>",
    importedAt: "2026-06-13T00:00:00.000Z",
  });

  expect(document.paragraphs.map((paragraph) => paragraph.text)).toEqual([
    "Nested quotation.",
    "Separate paragraph.",
  ]);
});

test("HTML extraction normalizes whitespace while preserving paragraph boundaries", () => {
  const document = extractHtmlDocument({
    html: "<p>First   paragraph<br>line.</p><p> Second\tparagraph. </p>",
    importedAt: "2026-06-13T00:00:00.000Z",
  });

  expect(document.paragraphs.map((paragraph) => paragraph.text)).toEqual([
    "First paragraph line.",
    "Second paragraph.",
  ]);
  expect(document.text).toBe("First paragraph line.\n\nSecond paragraph.");
});

function paragraphTexts(html: string): string[] {
  return extractHtmlDocument({ html, importedAt: "2026-06-13T00:00:00.000Z" }).paragraphs.map(
    (paragraph) => paragraph.text,
  );
}

test("a less-than sign inside a script does not swallow the rest of the page", () => {
  expect(
    paragraphTexts("<p>Before.</p><script>for(i=0;i<n;i++)a<b</script><p>After the script.</p>"),
  ).toEqual(["Before.", "After the script."]);
  expect(paragraphTexts('<svg class="icon"/><p>After the icon.</p>')).toEqual(["After the icon."]);
});

test("inline markup keeps the words of a paragraph in order", () => {
  expect(paragraphTexts("<p>The <b>quick</b> brown <a href='#'>fox</a> jumps.</p>")).toEqual([
    "The quick brown fox jumps.",
  ]);
  expect(paragraphTexts("<p>H<sub>2</sub>O is <em>un</em>likely<br>dry.</p>")).toEqual([
    "H2O is unlikely dry.",
  ]);
  expect(paragraphTexts("<p><b>Bold <i>both</b> italic</i> tail.</p>")).toEqual([
    "Bold both italic tail.",
  ]);
});

test("omitted end tags keep every paragraph, list item and cell", () => {
  expect(paragraphTexts("<p>First.<p>Second.<ul><li>One<li>Two</ul>")).toEqual([
    "First.",
    "Second.",
    "One",
    "Two",
  ]);
  expect(paragraphTexts("<table><tr><td>A<td>B<tr><td>C</table>")).toEqual(["A", "B", "C"]);
  expect(paragraphTexts("<ul><li>Outer<ul><li>Inner</li></ul></li></ul>")).toEqual(["Inner"]);
});

test("character references are decoded exactly once", () => {
  expect(
    paragraphTexts(
      "<p>M&uuml;ller &amp; S&#246;hne &#x2013; &bdquo;gut&ldquo; it&#8217;s&nbsp;ok</p>",
    ),
  ).toEqual(["Müller & Söhne – „gut“ it’s ok"]);
  expect(paragraphTexts("<p>Write &amp;lt; for &lt; and &unknown; stays</p>")).toEqual([
    "Write &lt; for < and &unknown; stays",
  ]);
  expect(paragraphTexts("<p>&#150; &#0; &#xD800; &#x110000;</p>")).toEqual(["– � � �"]);
});

test("a greater-than sign in a quoted attribute does not end the tag", () => {
  expect(paragraphTexts(`<p title="a > b" data-x='c > d'>Visible 1 < 2.</p>`)).toEqual([
    "Visible 1 < 2.",
  ]);
});

test("files uploaded together get different document ids", () => {
  const upload = (sourceUri: string, html: string) =>
    extractHtmlDocument({ sourceUri, html, importedAt: "2026-06-13T00:00:00.000Z" }).id;

  expect(upload("index.html", "<p>One</p>")).not.toBe(upload("index.html", "<p>Two</p>"));
  expect(upload("aw.html", "<p>One</p>")).not.toBe(upload("c9.html", "<p>One</p>"));
});
