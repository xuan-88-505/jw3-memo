import { describe, expect, it } from "vitest";
import type { NoteImage } from "@/lib/image";
import {
  createNoteDocument,
  insertNoteImages,
  noteTextLinks,
  removeNoteImage,
  safeNoteImageSource,
  serializeNoteDocument,
  type NoteImagePart,
  type NotePart,
} from "./RecordNoteBody.model";

const image = (id: string): NoteImage => ({
  id,
  src: "data:image/png;base64,YQ==",
  w: 20,
  h: 10,
});
const slot = (key: string): NoteImagePart => ({
  kind: "image",
  key,
  phase: "pending",
  attempt: 1,
});
const ready = (parts: NotePart[], key: string): NotePart[] =>
  parts.map(part =>
    part.key === key && part.kind === "image"
      ? { ...part, phase: "ready", image: image(key) }
      : part
  );

describe("RecordNoteBody local document", () => {
  it("initializes legacy pictures at the end and preserves every newline", () => {
    const initial = {
      body: "第一行\n\n第二行\n",
      images: [image("a"), image("b")],
    };
    expect(serializeNoteDocument(createNoteDocument(initial))).toEqual({
      ...initial,
      imageOffsets: [initial.body.length, initial.body.length],
    });
  });

  it("round trips empty bodies and multiple pictures at one offset", () => {
    const initial = {
      body: "",
      images: [image("a"), image("b")],
      imageOffsets: [0, 0],
    };
    expect(serializeNoteDocument(createNoteDocument(initial))).toEqual(initial);
  });

  it("sorts images with their offsets, clamps invalid positions, and keeps stable ties", () => {
    const parts = createNoteDocument({
      body: "abc",
      images: [image("a"), image("b"), image("c"), image("d"), image("e")],
      imageOffsets: [2.9, -4, Infinity, 2, NaN],
    });
    const value = serializeNoteDocument(parts);
    expect(value.images.map(image => image.id)).toEqual([
      "b",
      "a",
      "d",
      "c",
      "e",
    ]);
    expect(value.imageOffsets).toEqual([0, 2, 2, 3, 3]);
    expect(value.body).toBe("abc");
  });

  it("does not retain mutable references to initial or emitted images", () => {
    const initial = { body: "text", images: [image("a")] };
    const parts = createNoteDocument(initial);
    initial.images[0].src = "changed";
    const emitted = serializeNoteDocument(parts);
    expect(emitted.images[0].src).not.toBe("changed");
    emitted.images[0].src = "changed again";
    expect(serializeNoteDocument(parts).images[0].src).not.toBe(
      "changed again"
    );
  });

  it("replaces a selected range with reserved image positions, preserving outside text", () => {
    const initial = createNoteDocument({ body: "前选择后\n末", images: [] });
    const parts = insertNoteImages(initial, "text:start", 1, 3, [
      slot("a"),
      slot("b"),
    ]);
    expect(parts.map(part => part.key)).toEqual([
      "text:start",
      "a",
      "text:a",
      "b",
      "text:b",
    ]);
    expect(serializeNoteDocument(parts)).toEqual({
      body: "前后\n末",
      images: [],
      imageOffsets: [],
    });
    const done = serializeNoteDocument(ready(ready(parts, "b"), "a"));
    expect(done.images.map(image => image.id)).toEqual(["a", "b"]);
    expect(done.imageOffsets).toEqual([1, 1]);
  });

  it("anchors late completions after edits, using UTF-16 offsets for Chinese and emoji", () => {
    let parts = insertNoteImages(
      createNoteDocument({ body: "中😀文", images: [] }),
      "text:start",
      3,
      3,
      [slot("a")]
    );
    const before = parts[0];
    const after = parts[2];
    if (before.kind === "text") before.body = "新\n中😀";
    if (after.kind === "text") after.body += "结尾";
    parts = ready(parts, "a");
    expect(serializeNoteDocument(parts)).toEqual({
      body: "新\n中😀文结尾",
      images: [image("a")],
      imageOffsets: [5],
    });
  });

  it("keeps overlapping batches in caret order even if processing settles backwards", () => {
    let parts = insertNoteImages(
      createNoteDocument({ body: "AB", images: [] }),
      "text:start",
      1,
      1,
      [slot("first")]
    );
    parts = insertNoteImages(parts, "text:first", 0, 0, [slot("second")]);
    parts = ready(parts, "second");
    expect(serializeNoteDocument(parts).images.map(image => image.id)).toEqual([
      "second",
    ]);
    parts = ready(parts, "first");
    expect(serializeNoteDocument(parts).images.map(image => image.id)).toEqual([
      "first",
      "second",
    ]);
    expect(serializeNoteDocument(parts).imageOffsets).toEqual([1, 1]);
  });

  it("failed slots are not persisted and removal joins text without inventing whitespace", () => {
    let parts = insertNoteImages(
      createNoteDocument({ body: "a\nb", images: [] }),
      "text:start",
      2,
      2,
      [slot("failed")]
    );
    parts = parts.map(part =>
      part.kind === "image"
        ? { ...part, phase: "failed", error: "failure" }
        : part
    );
    expect(serializeNoteDocument(parts)).toEqual({
      body: "a\nb",
      images: [],
      imageOffsets: [],
    });
    expect(removeNoteImage(parts, "failed")).toEqual([
      { kind: "text", key: "text:start", body: "a\nb" },
    ]);
  });

  it("removing a ready picture leaves remaining images at correct positions", () => {
    const parts = createNoteDocument({
      body: "123456",
      images: [image("a"), image("b")],
      imageOffsets: [2, 4],
    });
    expect(serializeNoteDocument(removeNoteImage(parts, "initial:0"))).toEqual({
      body: "123456",
      images: [image("b")],
      imageOffsets: [4],
    });
    expect(removeNoteImage(parts, "missing")).toBe(parts);
    expect(insertNoteImages(parts, "missing", 0, 0, [slot("a")])).toBe(parts);
  });
});

describe("RecordNoteBody safe plain-text reading", () => {
  it("keeps text and newlines verbatim, with only explicit http(s) links", () => {
    const text =
      "第一行\nhttps://example.com/path?a=1&b=2\nhttp://example.org。\n<script>alert(1)</script> javascript:alert(1)";
    const parts = noteTextLinks(text);
    expect(parts.map(part => part.text).join("")).toBe(text);
    expect(parts.flatMap(part => (part.href ? [part.href] : []))).toEqual([
      "https://example.com/path?a=1&b=2",
      "http://example.org/",
    ]);
  });

  it("rejects non-http schemes, malformed URLs and credential-spoofing links", () => {
    const text =
      "javascript:alert(1) data:text/html,a file:///tmp/a //example.com https:// https://user:pass@example.com";
    expect(noteTextLinks(text).some(part => part.href)).toBe(false);
    expect(
      noteTextLinks(text)
        .map(part => part.text)
        .join("")
    ).toBe(text);
  });

  it("keeps balanced URL parentheses but trims prose punctuation", () => {
    const text =
      "(https://example.com/a(b))，下一行\nhttps://example.org/test.";
    const parts = noteTextLinks(text);
    expect(parts.filter(part => part.href).map(part => part.text)).toEqual([
      "https://example.com/a(b)",
      "https://example.org/test",
    ]);
    expect(parts.map(part => part.text).join("")).toBe(text);
  });

  it("limits image sources to raster data, safe app paths and http(s)", () => {
    for (const source of [
      "javascript:alert(1)",
      "data:image/svg+xml,<svg/>",
      "data:text/html,<script/>",
      "file:///etc/passwd",
      "//evil.test/a",
      "/\\evil.test/a",
      "https://user:pass@example.com/a",
    ]) {
      expect(safeNoteImageSource(source)).toBeUndefined();
    }
    for (const source of [
      "data:image/png;base64,YQ==",
      "data:image/webp;base64,YQ==",
      "https://example.com/a.png",
      "http://example.com/a.png",
      "/images/a.webp",
    ]) {
      expect(safeNoteImageSource(source)).toBe(source);
    }
  });
});
