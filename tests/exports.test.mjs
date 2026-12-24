import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { formatPrompt, readPrompt, fileStem } from "../src/formats.mjs";
import { makeWord, makeWorkbook } from "../src/office.mjs";
import { toHtml } from "../src/footnotes.mjs";

const sample = [
  "# Class & notes",
  "Text with **bold**, *italics* and " + String.fromCharCode(96) + "a < b" + String.fromCharCode(96) + ".",
  "1. First item\n2. Second item\n   - Nested bullet",
  "عنوان بالعربية",
  "| ID | Amount | Text |\n|---|---|---|\n| 001 | -12.5 | =1+3 |\n| 002 | 0 | A & B |",
  "| Name |\n|---|\n| Élise |",
].join("\n\n");

test("file requests round trip, regular prompts are unchanged, long inputs fail before sending", () => {
  const text = "Draft a summary\n\nKeep this paragraph.";
  for (const format of ["chat","word","excel","pdf"])
    assert.deepEqual(readPrompt(formatPrompt(text,format)), {text,format});
  assert.equal(formatPrompt(text,"chat"), text);
  assert.throws(() => formatPrompt("x".repeat(8000),"word"), /Shorten/);
  const saved = "Folio will create the file from your reply. " + formatPrompt(text,"word").split("your reply. ")[1];
  assert.deepEqual(readPrompt(saved), {text,format:"word"}, "replies saved before the rename keep their format");
  assert.equal(fileStem("CON"),"Portal document");
  assert.equal(fileStem('A: "budget" / 2026?.docx'),"A budget 2026");
  assert.equal(fileStem("ملف.docx"),"ملف");
});

test("editable Word has paragraphs, nested numbering, RTL, formatting and tables", async () => {
  const zip = await JSZip.loadAsync(await makeWord(sample), {checkCRC32:true});
  for (const file of ["[Content_Types].xml","_rels/.rels","word/styles.xml","word/_rels/document.xml.rels"])
    assert.ok(zip.file(file));
  const doc = await zip.file("word/document.xml").async("string");
  assert.match(doc, /Class &amp; notes/);
  assert.match(doc, /a &lt; b/);
  assert.match(doc, /w:pStyle w:val="Heading1"/);
  assert.match(doc, /w:bidi/);
  assert.match(doc, /w:b\/>.*bold/);
  assert.match(doc, /w:i\/>.*italics/);
  assert.equal(doc.match(/<w:tbl>/g).length,2);
  assert.equal(doc.match(/<w:numPr>/g).length,3);
  assert.match(doc,/Nested bullet/);
  const list = await zip.file("word/numbering.xml").async("string");
  assert.match(list,/decimal/);
  assert.match(list,/bullet/);
});

test("workbooks have one filtered sheet per table and keep formula-like cells inert", async () => {
  const zip = await JSZip.loadAsync(await makeWorkbook(sample), {checkCRC32:true});
  const sheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  assert.match(sheet, /<v>-12.5<\/v>/);
  assert.match(sheet, />001<\/t>/);
  assert.match(sheet, />=1\+3<\/t>/);
  assert.match(sheet, /A &amp; B/);
  assert.doesNotMatch(sheet, /<f[ >]/);
  assert.match(sheet, /autoFilter ref="A1:C3"/);
  assert.match(await zip.file("xl/worksheets/sheet2.xml").async("string"), /Élise/);
  assert.throws(() => makeWorkbook("No data"), /Markdown table/);
});

test("untrusted links, control characters and raw HTML cannot introduce active Word content", async () => {
  const zip = await JSZip.loadAsync(await makeWord("See [here](https://example.org) \x01& <em>notes</em>\n\n<script>ignored()</script>"));
  const doc = await zip.file("word/document.xml").async("string");
  assert.match(doc,/here/);
  assert.doesNotMatch(doc, /example\.org|<script|ignored\(\)|\x01/);
  assert.doesNotMatch(await zip.file("word/_rels/document.xml.rels").async("string"), /External/);
});

const noted = "نص أوّل[^b] ثم[^a][^b]، و`[^a]` و[^missing].\n\n| ID |\n|---|\n| 7[^a] |\n\n[^a]: *Familiaris Consortio*, 11\n    & more.\n[^b]: يوحنا بولس الثاني، <https://example.org/x_(y)>\n\nAfter.";

test("footnotes are numbered by first use on the page", () => {
  const { html, notes } = toHtml(noted);
  assert.match(html, /أوّل<sup data-note="1">1<\/sup> ثم<sup data-note="2">2<\/sup><sup>, <\/sup><sup data-note="1">1<\/sup>/);
  assert.match(html, /<code>\[\^a\]<\/code>/);
  assert.match(html, /\[\^missing\]/);
  assert.match(html, /After\./);
  assert.doesNotMatch(html, /Familiaris/);
  assert.match(notes[0], /يوحنا/);
  assert.equal(notes[1], "<em>Familiaris Consortio</em>, 11 &amp; more.");
  assert.doesNotMatch(toHtml("Still typing[^1]", true).html, /\^/);
});

test("Word files get real footnotes, and repeated markers refer to the first one", async () => {
  const zip = await JSZip.loadAsync(await makeWord(noted));
  const read = (name) => zip.file(name).async("string");
  const doc = await read("word/document.xml"), foot = await read("word/footnotes.xml");
  assert.deepEqual([...doc.matchAll(/<w:footnoteReference w:id="(\d+)"/g)].map((m) => m[1]), ["1", "2"]);
  assert.equal(doc.match(/NOTEREF _RefNote[12] /g).length, 2);
  assert.match(foot, /w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"\/><w:bidi\/>.*يوحنا/);
  assert.match(foot, /<w:i\/>.*Familiaris Consortio/);
  assert.match(foot, /example\.org\/x_\(y\)/);
  assert.match(await read("[Content_Types].xml"), /footnotes\.xml" ContentType="[^"]*footnotes\+xml/);
  assert.match(await read("word/_rels/document.xml.rels"), /relationships\/footnotes" Target="footnotes\.xml/);
  assert.equal((await JSZip.loadAsync(await makeWord("No notes"))).file("word/footnotes.xml"), null);
  const sheet = await (await JSZip.loadAsync(await makeWorkbook(noted))).file("xl/worksheets/sheet1.xml").async("string");
  assert.match(sheet, /<v>7<\/v>/);
});
