import type { NoteImage } from "@/lib/image";

export type RecordNoteValue = {
  body: string;
  images: NoteImage[];
  /** UTF-16 offsets into body, in images order; equal offsets keep image order. */
  imageOffsets: number[];
};

export type NoteTextPart = { kind: "text"; key: string; body: string };
export type NoteImagePart = {
  kind: "image";
  key: string;
  phase: "pending" | "ready" | "failed";
  image?: NoteImage;
  file?: File;
  error?: string;
  attempt: number;
};
export type NotePart = NoteTextPart | NoteImagePart;

export function createNoteDocument(initial: {
  body: string;
  images: NoteImage[];
  imageOffsets?: number[];
}): NotePart[] {
  const entries = initial.images.map((image, index) => {
    const offset = initial.imageOffsets?.[index];
    return {
      image,
      index,
      offset:
        typeof offset === "number" && Number.isFinite(offset)
          ? Math.max(0, Math.min(initial.body.length, Math.trunc(offset)))
          : initial.body.length,
    };
  });
  entries.sort((a, b) => a.offset - b.offset || a.index - b.index);
  const parts: NotePart[] = [];
  let previous = 0;
  let textKey = "text:start";
  for (const { image, index, offset } of entries) {
    const key = `initial:${index}`;
    parts.push({
      kind: "text",
      key: textKey,
      body: initial.body.slice(previous, offset),
    });
    parts.push({
      kind: "image",
      key,
      phase: "ready",
      image: { ...image },
      attempt: 0,
    });
    previous = offset;
    textKey = `text:${key}`;
  }
  parts.push({
    kind: "text",
    key: textKey,
    body: initial.body.slice(previous),
  });
  return parts;
}

/** Pending/failed placeholders reserve their location, but are never persisted. */
export function serializeNoteDocument(parts: NotePart[]): RecordNoteValue {
  let body = "";
  const images: NoteImage[] = [];
  const imageOffsets: number[] = [];
  for (const part of parts) {
    if (part.kind === "text") body += part.body;
    else if (part.phase === "ready" && part.image) {
      images.push({ ...part.image });
      imageOffsets.push(body.length);
    }
  }
  return { body, images, imageOffsets };
}

/** Split only the active text run. All other keys (and native textareas) survive. */
export function insertNoteImages(
  parts: NotePart[],
  textKey: string,
  start: number,
  end: number,
  images: NoteImagePart[]
): NotePart[] {
  if (!images.length) return parts;
  const index = parts.findIndex(
    part => part.kind === "text" && part.key === textKey
  );
  const text = parts[index];
  if (!text || text.kind !== "text") return parts;
  const from = Math.max(0, Math.min(text.body.length, Math.min(start, end)));
  const to = Math.max(from, Math.min(text.body.length, Math.max(start, end)));
  const inserted: NotePart[] = [{ ...text, body: text.body.slice(0, from) }];
  images.forEach((image, i) => {
    inserted.push(image, {
      kind: "text",
      key: `text:${image.key}`,
      body: i === images.length - 1 ? text.body.slice(to) : "",
    });
  });
  return [...parts.slice(0, index), ...inserted, ...parts.slice(index + 1)];
}

/** Removing a picture joins its two text runs, without adding/removing newlines. */
export function removeNoteImage(parts: NotePart[], key: string): NotePart[] {
  const index = parts.findIndex(
    part => part.kind === "image" && part.key === key
  );
  if (index < 0) return parts;
  const before = parts[index - 1];
  const after = parts[index + 1];
  if (before?.kind !== "text" || after?.kind !== "text") return parts;
  return [
    ...parts.slice(0, index - 1),
    { ...before, body: before.body + after.body },
    ...parts.slice(index + 2),
  ];
}

export type NoteLinkPart = { text: string; href?: string };

/** No HTML parsing, markdown interpretation, relative URLs or executable schemes. */
export function noteTextLinks(body: string): NoteLinkPart[] {
  const parts: NoteLinkPart[] = [];
  const pattern =
    /https?:\/\/[^\s<>"'`，。！？；：、（）【】《》「」『』\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/giu;
  let previous = 0;
  for (const match of body.matchAll(pattern)) {
    let text = match[0].replace(/[.,!?;:，。！？；：、）】》」』]+$/u, "");
    // Keep balanced parentheses in URLs, but not prose's closing parenthesis.
    while (
      text.endsWith(")") &&
      (text.match(/\)/g)?.length ?? 0) > (text.match(/\(/g)?.length ?? 0)
    ) {
      text = text.slice(0, -1);
    }
    try {
      const url = new URL(text);
      if (
        !/^https?:$/.test(url.protocol) ||
        !url.hostname ||
        url.username ||
        url.password
      )
        continue;
      const index = match.index!;
      if (index > previous) parts.push({ text: body.slice(previous, index) });
      parts.push({ text, href: url.href });
      previous = index + text.length;
    } catch {
      // Malformed URLs remain ordinary, escaped React text.
    }
  }
  if (previous < body.length) parts.push({ text: body.slice(previous) });
  return parts;
}

/** Existing images may be local raster data URLs, application paths or HTTP(S). */
export function safeNoteImageSource(src: string): string | undefined {
  if (/^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/=\r\n]+$/i.test(src))
    return src;
  if (/^\/(?![\/\\])[^\u0000-\u0020\\]*$/.test(src)) return src;
  try {
    const url = new URL(src);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    // Never pass untrusted executable/data-HTML/SVG URLs to an image element.
  }
  return undefined;
}
