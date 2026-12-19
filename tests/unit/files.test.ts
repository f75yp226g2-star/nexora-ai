import { describe, expect, it } from "vitest";
import { analyzeCsv, detectFile, extractText, sanitizeFilename } from "@/lib/server/files";
import { AppError } from "@/lib/server/errors";

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

describe("file type detection by content", () => {
  it("identifies images by magic bytes regardless of name", () => {
    expect(detectFile(png, "photo.jpg")).toMatchObject({ kind: "image", mime: "image/png" });
    expect(detectFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), "x")).toMatchObject({ mime: "image/jpeg" });
  });
  it("identifies PDFs and text/CSV", () => {
    expect(detectFile(Buffer.from("%PDF-1.7\n"), "a.pdf")).toMatchObject({ kind: "document", mime: "application/pdf" });
    expect(detectFile(Buffer.from("a,b\n1,2\n"), "data.csv")).toMatchObject({ kind: "data" });
    expect(detectFile(Buffer.from("print('hi')"), "x.py")).toMatchObject({ kind: "document", mime: "text/plain" });
  });
  it("rejects executables, binaries disguised as text and SVG", () => {
    expect(() => detectFile(Buffer.from("MZ\x90\x00binary"), "setup.exe")).toThrow(AppError);
    expect(() => detectFile(Buffer.from([0x41, 0x00, 0x42]), "notes.txt")).toThrow(AppError);
    expect(() => detectFile(Buffer.from("<svg onload=alert(1)>"), "x.svg")).toThrow(AppError);
    expect(() => detectFile(Buffer.from("PK\x03\x04junk"), "x.zip")).toThrow(AppError);
  });
  it("sanitizes filenames", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename('a<b>:"c|?.txt')).toBe("a_b___c__.txt");
    expect(sanitizeFilename("")).toBe("file");
  });
});

describe("CSV analysis", () => {
  it("computes column statistics", () => {
    const r = analyzeCsv("name,age,score\nAna,30,9.5\nBo,40,7.5\nCy,,8\n");
    expect(r.meta).toMatchObject({ rows: 3, columns: 3 });
    expect(r.text).toContain("age");
    expect(r.text).toMatch(/mean[^\n]*35/);
  });
  it("extracts text from plain text files", async () => {
    const buf = Buffer.from("שלום עולם\nhello");
    const r = await extractText(buf, detectFile(buf, "n.md"));
    expect(r?.text).toContain("שלום עולם");
  });
});
