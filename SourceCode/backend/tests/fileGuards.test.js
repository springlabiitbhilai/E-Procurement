import test from "node:test";
import assert from "node:assert/strict";
import { isPdf, isWord, requirePdf, requireWord, safeBaseName, uniqueFileName } from "../utils/fileGuards.js";

const file = (name, bytes) => ({ originalname: name, buffer: Buffer.from(bytes) });

test("PDF: needs .pdf name AND %PDF- header", () => {
  assert.equal(isPdf(file("a.pdf", "%PDF-1.7 ...")), true);
  assert.equal(isPdf(file("a.pdf", "<html><script>alert(1)</script>")), false);
  assert.equal(isPdf(file("a.exe", "%PDF-1.7")), false);
  assert.equal(isPdf(file("a.pdf", "")), false);
  assert.throws(() => requirePdf(file("a.pdf", "MZ...")), { status: 400 });
});

test("Word: docx must be a zip containing word/, doc must be OLE", () => {
  const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("...word/document.xml...")]);
  const xlsx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("...xl/workbook.xml...")]);
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  assert.equal(isWord({ originalname: "f.docx", buffer: docx }), true);
  assert.equal(isWord({ originalname: "f.docx", buffer: xlsx }), false);
  assert.equal(isWord({ originalname: "f.docx", buffer: Buffer.from("plain text") }), false);
  assert.equal(isWord({ originalname: "f.doc", buffer: ole }), true);
  assert.equal(isWord({ originalname: "f.doc", buffer: docx }), false);
  assert.equal(isWord({ originalname: "f.pdf", buffer: ole }), false);
  assert.throws(() => requireWord(file("f.docx", "text")), { status: 400 });
});

test("stored names are safe and never repeat", () => {
  assert.equal(safeBaseName("../../etc/Sanction Order (final).pdf"), "Sanction-Order-final");
  assert.equal(safeBaseName("???.pdf"), "file");
  const a = uniqueFileName("sanction-order", ".pdf");
  const b = uniqueFileName("sanction-order", ".pdf");
  assert.notEqual(a, b);
  assert.match(a, /^sanction-order-[a-f0-9]{32}\.pdf$/);
});
