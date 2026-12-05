// A real Word (.docx) offer letter built on the clinic's original Word template (assets/offer-letter-template.docx):
// its letterhead sits in the page header, so the logo is on EVERY page. Signature lines and page numbers are added to every page footer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PizZip from "pizzip";

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets", "offer-letter-template.docx");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FONT = '<w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';

// "**bold**" and "__underline__" inside a line -> Word runs
function runs(line, base = {}) {
  const out = []; let bold = !!base.bold, under = !!base.under, buf = "";
  const flush = () => { if (buf) { out.push(`<w:r><w:rPr>${FONT}${bold ? "<w:b/>" : ""}${under ? '<w:u w:val="single"/>' : ""}<w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">${esc(buf)}</w:t></w:r>`); buf = ""; } };
  for (let i = 0; i < line.length; i++) {
    if (line.startsWith("**", i)) { flush(); bold = !bold; i++; continue; }
    if (line.startsWith("__", i)) { flush(); under = !under; i++; continue; }
    buf += line[i];
  }
  flush(); return out.join("");
}
const para = (inner, { jc = "both", after = 140, before = 0, keep = false, num = null, pageBreakBefore = false, indent = null } = {}) =>
  `<w:p><w:pPr>${keep ? "<w:keepNext/>" : ""}${pageBreakBefore ? "<w:pageBreakBefore/>" : ""}${num ? `<w:numPr><w:ilvl w:val="${num.lvl}"/><w:numId w:val="3"/></w:numPr>` : ""}<w:spacing w:before="${before}" w:after="${after}" w:line="276" w:lineRule="auto"/>${indent ? `<w:ind w:left="${indent}"/>` : ""}<w:jc w:val="${jc}"/></w:pPr>${inner}</w:p>`;

export function docxBody(markup) {
  const lines = String(markup || "").replace(/\r/g, "").split("\n");
  let xml = "", sec = 0, block = [], nextBreak = false;
  const flush = () => {
    if (!block.length) return;
    const inner = block.map((l) => runs(l)).join('<w:r><w:br/></w:r>');
    xml += para(inner, { jc: block.length > 1 ? "left" : "both", pageBreakBefore: nextBreak }); nextBreak = false; block = [];
  };
  for (const raw of lines) {
    const t = raw.trim();
    if (t === "[[initials]]") continue;
    if (t === "---") { flush(); nextBreak = true; continue; }
    if (t === "[[gap]]") { flush(); xml += para("", { after: 480 }); continue; }
    if (t === "[[line]]") { flush(); xml += para(`<w:r><w:rPr>${FONT}<w:sz w:val="24"/></w:rPr><w:t>${"_".repeat(34)}</w:t></w:r>`, { jc: "left", after: 40, before: 560, keep: true }); continue; }
    if (t === "[[dateline]]") { flush(); xml += para(`<w:r><w:rPr>${FONT}<w:sz w:val="24"/></w:rPr><w:t xml:space="preserve">Date:  ____ / ____ / ________</w:t></w:r>`, { jc: "left", before: 200 }); continue; }
    if (!t) { flush(); continue; }
    let m;
    if ((m = raw.match(/^# (.+)/))) { flush(); sec = 0; xml += para(runs(m[1], { bold: true, under: true }), { jc: "center", before: 120, after: 200, keep: true, pageBreakBefore: nextBreak }); nextBreak = false; continue; }
    if ((m = raw.match(/^## (.+)/))) { flush(); sec++; xml += para(runs(`${sec}. ${m[1]}`, { bold: true }), { jc: "left", before: 200, after: 80, keep: true, pageBreakBefore: nextBreak }); nextBreak = false; continue; }
    if ((m = raw.match(/^ {2,}- (.*)/))) { flush(); if (m[1].trim()) xml += para(runs(m[1]), { num: { lvl: 1 }, after: 80 }); continue; }
    if ((m = raw.match(/^- (.*)/))) { flush(); xml += para(runs(m[1]), { num: { lvl: 0 }, after: 80 }); continue; }
    block.push(raw);
  }
  flush();
  return xml;
}

export function buildDocx(markup, { name = "" } = {}) {
  const zip = new PizZip(fs.readFileSync(TEMPLATE));
  let doc = zip.file("word/document.xml").asText();
  const withInitials = /^\s*\[\[initials\]\]\s*$/m.test(String(markup || ""));
  const a = doc.indexOf("<w:body>") + "<w:body>".length, b = doc.lastIndexOf("</w:body>");
  const footerRef = '<w:footerReference w:type="default" r:id="rIdFtr1"/>';
  // A4 page, the original letterhead header kept, footer added
  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rId7"/><w:headerReference w:type="first" r:id="rId7"/><w:headerReference w:type="even" r:id="rId7"/>${footerRef}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1247" w:left="1304" w:header="567" w:footer="500" w:gutter="0"/><w:cols w:space="720"/><w:docGrid w:linePitch="360"/></w:sectPr>`;
  doc = doc.slice(0, a) + docxBody(markup) + sect + doc.slice(b);
  zip.file("word/document.xml", doc);
  const small = (t) => `<w:r><w:rPr>${FONT}<w:color w:val="555555"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  const fld = (c) => `<w:r><w:rPr>${FONT}<w:color w:val="555555"/><w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr>${FONT}<w:sz w:val="18"/></w:rPr><w:instrText xml:space="preserve"> ${c} </w:instrText></w:r><w:r><w:rPr>${FONT}<w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr>${FONT}<w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr>${FONT}<w:sz w:val="18"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`;
  const footer = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="BBBBBB"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="9298"/></w:tabs><w:spacing w:before="0" w:after="0"/></w:pPr>`
    + `${small(withInitials ? "Initials:   Employer ________     Employee ________" : name ? `Offer letter - ${name}` : "")}<w:r><w:tab/></w:r>${small("Page ")}${fld("PAGE")}${small(" of ")}${fld("NUMPAGES")}</w:p></w:ftr>`;
  zip.file("word/footer1.xml", footer);
  let rels = zip.file("word/_rels/document.xml.rels").asText();
  rels = rels.replace("</Relationships>", '<Relationship Id="rIdFtr1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels", rels);
  let ct = zip.file("[Content_Types].xml").asText();
  ct = ct.replace("</Types>", '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>');
  zip.file("[Content_Types].xml", ct);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}
