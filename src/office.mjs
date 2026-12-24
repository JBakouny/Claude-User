import JSZip from "jszip";
import { parse } from "./footnotes.mjs";

const schema = "http://schemas.openxmlformats.org/";
const rel = schema + "officeDocument/2006/relationships";
const types = "application/vnd.openxmlformats-officedocument.";
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const xml = (text) => String(text).toWellFormed()
  .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&apos;");

// Only internal package relationships. Never embed model-provided URLs or HTML.
function relationships(entries) {
  return '<Relationships xmlns="' + schema + 'package/2006/relationships">' +
    entries.map(([type, path], i) => '<Relationship Id="rId' + (i+1) +
      '" Type="' + rel + '/' + type + '" Target="' + path + '"/>').join("") +
    '</Relationships>';
}

function pack(folder, main, content, parts) {
  const zip = new JSZip();
  const put = (path, body) => zip.file(path, declaration + body);
  const prefix = folder === "word" ? "wordprocessingml." : "spreadsheetml.";
  const path = folder + "/" + main + ".xml";
  put("_rels/.rels", relationships([["officeDocument", path]]));
  put(path, content);
  put(folder + "/_rels/" + main + ".xml.rels", relationships(parts));
  const override = (file, kind) => '<Override PartName="/' + file +
    '" ContentType="' + types + prefix + kind + '+xml"/>';
  let manifests = override(path, main === "document" ? "document.main" : "sheet.main");
  for (const [kind, file, body] of parts) {
    put(folder + "/" + file, body);
    manifests += override(folder + "/" + file, kind);
  }
  put("[Content_Types].xml", '<Types xmlns="' + schema + 'package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' + manifests + '</Types>');
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

function inline(tokens, style = {}) {
  return tokens.flatMap(t => {
    if (t.type === "html") return /^<br\s*\/?>$/i.test(t.raw) ? [{text:"\n"}] : [];
    if (t.type === "br") return [{text:"\n"}];
    if (t.type === "footnote") return [t.number ? {text:"", note:t} : {...style, text:t.raw}];
    if (t.tokens) return inline(t.tokens, { ...style, [t.type]: true });
    return [{ ...style, code: t.type === "codespan", text: t.text ?? "" }];
  });
}
const plain = runs => runs.map(r => r.text).join("");
const cells = t => [t.header, ...t.rows].map(row => row.map(cell => inline(cell.tokens)));
const rtl = text => /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text);
const wordNS = schema + "wordprocessingml/2006/main";
const mark = '<w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>';
// The first marker owns the note. Later ones refer back to it, so Word keeps the numbers in step.
function noteMark({ number, first }) {
  const name = "_RefNote" + number;
  return first
    ? '<w:bookmarkStart w:id="' + number + '" w:name="' + name + '"/><w:r>' + mark +
      '<w:footnoteReference w:id="' + number + '"/></w:r><w:bookmarkEnd w:id="' + number + '"/>'
    : '<w:fldSimple w:instr=" NOTEREF ' + name + ' \\f \\h "><w:r>' + mark + '<w:t>' + number + '</w:t></w:r></w:fldSimple>';
}
function run(r, bold) {
  if (r.note) return noteMark(r.note);
  const props = [
    r.code && '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>',
    (bold || r.strong) && '<w:b/><w:bCs/>',
    r.em && '<w:i/><w:iCs/>',
    r.del && '<w:strike/>',
    rtl(r.text) && '<w:rtl/>',
  ].filter(Boolean).join("");
  return '<w:r><w:rPr>' + props + '</w:rPr>' +
    r.text.split(/\r?\n/).map(line => '<w:t xml:space="preserve">' + xml(line) + '</w:t>').join('<w:br/>') + '</w:r>';
}
function para(runs, style = "Normal", list = "", bold = false, before = "") {
  const bidi = rtl(plain(runs)) ? "<w:bidi/>" : "";
  return '<w:p><w:pPr><w:pStyle w:val="' + style + '"/>' + list + bidi +
    '</w:pPr>' + before + runs.map((r,i) =>
      (r.note && runs[i-1]?.note ? '<w:r>' + mark + '<w:t xml:space="preserve">, </w:t></w:r>' : '') + run(r, bold)).join("") + '</w:p>';
}
const fonts = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/>';
const styles = '<w:styles xmlns:w="' + wordNS + '">' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
  '<w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr>' +
  '<w:rPr>' + fonts + '<w:sz w:val="23"/><w:szCs w:val="24"/></w:rPr></w:style>' +
  [38,31,27,25,24,23].map((size,i) => '<w:style w:type="paragraph" w:styleId="Heading' + (i+1) +
    '"><w:name w:val="heading ' + (i+1) + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:keepNext/><w:spacing w:before="200" w:after="130"/><w:outlineLvl w:val="' + i + '"/></w:pPr>' +
    '<w:rPr><w:b/><w:bCs/><w:color w:val="193D40"/><w:sz w:val="' + size +
    '"/><w:szCs w:val="' + size + '"/></w:rPr></w:style>').join("") +
  '<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/>' +
  '<w:pPr><w:spacing w:after="40" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="19"/><w:szCs w:val="20"/></w:rPr></w:style>' +
  '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/>' +
  '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style></w:styles>';

// Word requires the two separator entries before the notes themselves.
function footnoteParts(notes) {
  const separator = (id, type, tag) => '<w:footnote w:type="' + type + '" w:id="' + id + '"><w:p><w:r><w:' + tag + '/></w:r></w:p></w:footnote>';
  const start = '<w:r>' + mark + '<w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>';
  return [
    ["footnotes","footnotes.xml",'<w:footnotes xmlns:w="' + wordNS + '">' +
      separator(-1,"separator","separator") + separator(0,"continuationSeparator","continuationSeparator") +
      notes.map((note,i) => '<w:footnote w:id="' + (i+1) + '">' + para(inline(note),"FootnoteText","",false,start) + '</w:footnote>').join("") +
      '</w:footnotes>'],
    ["settings","settings.xml",'<w:settings xmlns:w="' + wordNS + '"><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr></w:settings>'],
  ];
}

function wordTable(t) {
  const width = Math.floor(9180 / t.header.length);
  const borders = ["top","left","bottom","right","insideH","insideV"]
    .map(side => '<w:' + side + ' w:val="single" w:sz="4" w:color="BDCFCB"/>').join("");
  return '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>' + borders +
    '</w:tblBorders></w:tblPr><w:tblGrid>' + ('<w:gridCol w:w="' + width + '"/>').repeat(t.header.length) +
    '</w:tblGrid>' + cells(t).map((row,i) => '<w:tr>' + (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') +
      row.map(runs => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' +
        (i ? '' : '<w:shd w:fill="E2EFEC"/>') + '</w:tcPr>' + para(runs, "Normal", "", !i) + '</w:tc>').join("") +
    '</w:tr>').join("") + '</w:tbl><w:p/>';
}

export function makeWord(markdown) {
  const defs = [], nums = [];
  function list(t, depth) {
    const id = nums.length + 1;
    defs.push('<w:abstractNum w:abstractNumId="' + id + '"><w:lvl w:ilvl="0">' +
      '<w:start w:val="' + (t.ordered ? t.start : 1) + '"/><w:numFmt w:val="' +
      (t.ordered ? 'decimal' : 'bullet') + '"/><w:lvlText w:val="' + (t.ordered ? '%1.' : '•') +
      '"/><w:pPr><w:ind w:left="' + (Math.min(depth,8)+1)*420 +
      '" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>');
    nums.push('<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + id + '"/></w:num>');
    const marker = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + id + '"/></w:numPr>';
    return t.items.map(item => {
      const children = [...item.tokens];
      const first = children[0];
      const runs = ["text","paragraph"].includes(first?.type) ? inline([children.shift()]) : [];
      if (item.task) runs.unshift({text: item.checked ? "☑ " : "☐ "});
      return para(runs, "Normal", marker) + blocks(children, depth+1);
    }).join("");
  }
  function blocks(tokens, depth = 0) {
    return tokens.map(t => {
      switch (t.type) {
        case "heading": return para(inline(t.tokens), "Heading" + t.depth);
        case "paragraph": case "text": return para(inline([t]));
        case "blockquote": return blocks(t.tokens, depth);
        case "list": return list(t, depth);
        case "code": return para([{text:t.text,code:true}]);
        case "table": return wordTable(t);
        case "hr": return '<w:p/>';
        default: return "";
      }
    }).join("");
  }
  const { tokens, notes } = parse(markdown);
  const body = blocks(tokens);
  if (!body) throw Error("No document text found. Try plain text or Markdown.");
  const content = '<w:document xmlns:w="' + wordNS + '"><w:body>' + body +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1360" w:bottom="1300" w:left="1360" w:header="650" w:footer="650" w:gutter="0"/></w:sectPr></w:body></w:document>';
  return pack("word","document",content,[
    ["styles","styles.xml",styles],
    ["numbering","numbering.xml",'<w:numbering xmlns:w="' + wordNS + '">' + defs.join("") + nums.join("") + '</w:numbering>'],
    ...(notes.length ? footnoteParts(notes) : []),
  ]);
}

const sheetNS = schema + "spreadsheetml/2006/main";
function columnName(n) {
  let name = "";
  for (; n; n = Math.floor((n-1)/26)) name = String.fromCharCode(65 + (n-1)%26) + name;
  return name;
}

function sheetCell(value, row, col) {
  const ref = columnName(col+1) + (row+1);
  if (value.length > 32767) throw Error("A table cell is too long for Excel.");
  // Never interpret formulas, links, leading-zero IDs or long identifiers as numbers.
  if (row && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && value.replace(/\D/g, "").length <= 15)
    return '<c r="' + ref + '"><v>' + value + '</v></c>';
  const text = xml(value.replace(/_x[0-9a-f]{4}_/gi, m => "_x005F_" + m.slice(1)));
  return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + text + '</t></is></c>';
}

function sheet(t) {
  if (t.header.length > 16384) throw Error("Too many columns for Excel.");
  const rows = cells(t).map(row => row.map(plain));
  const columns = rows[0].map((_,i) => {
    let width = 12;
    for (const row of rows) width = Math.max(width, Math.min(55, row[i].length + 3));
    return '<col min="' + (i+1) + '" max="' + (i+1) + '" width="' + width + '" customWidth="1"/>';
  });
  return '<worksheet xmlns="' + sheetNS + '"><sheetViews><sheetView workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols>' + columns.join("") + '</cols><sheetData>' +
    rows.map((row,i) => '<row r="' + (i+1) + '">' + row.map((v,j) => sheetCell(v,i,j)).join("") + '</row>').join("") +
    '</sheetData><autoFilter ref="A1:' + columnName(t.header.length) + rows.length + '"/></worksheet>';
}

export function makeWorkbook(markdown) {
  const tables = [];
  parse(markdown).walk(t => { if (t.type === "table") tables.push(t); });
  if (!tables.length) throw Error("Excel needs a Markdown table. Ask Claude to format the data as a table.");
  const content = '<workbook xmlns="' + sheetNS + '" xmlns:r="' + rel + '"><sheets>' +
    tables.map((_,i) => '<sheet name="Table ' + (i+1) + '" sheetId="' + (i+1) + '" r:id="rId' + (i+1) + '"/>').join("") +
    '</sheets></workbook>';
  return pack("xl","workbook",content,tables.map((t,i) =>
    ["worksheet","worksheets/sheet" + (i+1) + ".xml",sheet(t)]));
}
