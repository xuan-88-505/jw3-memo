import { Eye, ImagePlus, Loader2, Pencil, RotateCcw, X } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useImageViewer } from "@/components/common/ImageViewer";
import {
  fileToNoteImage,
  NOTE_IMAGE_LIMIT,
  NOTE_IMAGE_TYPES,
  type NoteImage,
} from "@/lib/image";
import { tx } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useImageRetry } from "@/lib/useImageRetry";
import { clipboardImages } from "./NoteImages";
import {
  createNoteDocument,
  insertNoteImages,
  noteTextLinks,
  removeNoteImage,
  safeNoteImageSource,
  serializeNoteDocument,
  type NoteImagePart,
  type NotePart,
  type NoteTextPart,
  type RecordNoteValue,
} from "./RecordNoteBody.model";

type Caret = { key: string; start: number; end: number };
const actionClass =
  "inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-[12px] text-paper-3 transition-colors hover:bg-paper/[0.06] hover:text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cinnabar-text/60 disabled:pointer-events-none disabled:opacity-35";

function fitTextArea(element: HTMLTextAreaElement) {
  element.style.height = "0px";
  element.style.height = `${element.scrollHeight}px`;
}

/** Uncontrolled native textareas keep selection, native undo and IME across renders. */
function NoteTextRun({
  part,
  id,
  label,
  placeholder,
  last,
  register,
  onInput,
  onCaret,
  onPaste,
}: {
  part: NoteTextPart;
  id: string;
  label: string;
  placeholder?: string;
  last: boolean;
  register: (key: string, element: HTMLTextAreaElement | null) => void;
  onInput: (key: string, value: string) => void;
  onCaret: (key: string, element: HTMLTextAreaElement) => void;
  onPaste: (
    event: React.ClipboardEvent<HTMLTextAreaElement>,
    key: string
  ) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    // Only structural operations (insert/remove a picture) change native values.
    if (!composing.current && element.value !== part.body)
      element.value = part.body;
    fitTextArea(element);
  });
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let previous = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== previous) {
        previous = element.clientWidth;
        fitTextArea(element);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <textarea
      ref={element => {
        ref.current = element;
        register(part.key, element);
      }}
      id={id}
      aria-label={label}
      placeholder={placeholder}
      rows={1}
      defaultValue={part.body}
      className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[14.5px] leading-[1.85] text-paper caret-cinnabar-text placeholder:text-paper-3/55 outline-none"
      style={{ minHeight: last ? 112 : 26 }}
      onChange={event => {
        onInput(part.key, event.currentTarget.value);
        onCaret(part.key, event.currentTarget);
        fitTextArea(event.currentTarget);
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={event => {
        composing.current = false;
        onInput(part.key, event.currentTarget.value);
        onCaret(part.key, event.currentTarget);
        fitTextArea(event.currentTarget);
      }}
      onSelect={event => onCaret(part.key, event.currentTarget)}
      onFocus={event => onCaret(part.key, event.currentTarget)}
      onBlur={event => onCaret(part.key, event.currentTarget)}
      onPaste={event => onPaste(event, part.key)}
      // File drops must not insert an operating-system path or arbitrary HTML.
      onDragOver={event => {
        if (Array.from(event.dataTransfer.types).includes("Files"))
          event.preventDefault();
      }}
      onDrop={event => {
        if (Array.from(event.dataTransfer.types).includes("Files"))
          event.preventDefault();
      }}
    />
  );
}

function ReadText({ body }: { body: string }) {
  return (
    <div className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.85] text-paper [overflow-wrap:anywhere]">
      {noteTextLinks(body).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-sm text-cinnabar-text underline decoration-cinnabar-text/40 underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cinnabar-text/60"
            onClick={event => event.stopPropagation()}
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </div>
  );
}

function NoteRaster({
  image,
  label,
  onOpen,
  onRetry,
}: {
  image: NoteImage;
  label: string;
  onOpen: (element: HTMLButtonElement) => void;
  onRetry: () => void;
}) {
  const src = safeNoteImageSource(image.src);
  const retry = useImageRetry(src);
  if (!src || retry.failed) {
    return (
      <div className="flex min-h-20 items-center gap-2 rounded bg-paper/[0.025] px-3 py-2 text-xs text-paper-3">
        <span>{tx("图片读不出来，换一张试试")}</span>
        {src && (
          <button type="button" className={actionClass} onClick={onRetry}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {tx("重试")}
          </button>
        )}
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-label={label}
      onClick={event => onOpen(event.currentTarget)}
      className="block max-w-full overflow-hidden rounded-lg bg-paper/[0.025] text-left ring-1 ring-inset ring-paper/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cinnabar-text/60"
    >
      <img
        src={src}
        alt={label}
        width={image.w}
        height={image.h}
        draggable={false}
        onError={retry.onError}
        className="block h-auto max-h-[420px] max-w-full object-contain"
      />
    </button>
  );
}

function NotePicture({
  image,
  label,
  onOpen,
}: {
  image: NoteImage;
  label: string;
  onOpen: (element: HTMLButtonElement) => void;
}) {
  const [attempt, retry] = useReducer(value => value + 1, 0);
  return (
    <NoteRaster
      key={attempt}
      image={image}
      label={label}
      onOpen={onOpen}
      onRetry={retry}
    />
  );
}

/**
 * Local, mount-initialized notebook body. The parent owns title/save and should
 * remount (key by record ID) to open another record, and block save while pending.
 * Text is stored verbatim; offsets are UTF-16 positions, never injected HTML.
 */
export function RecordNoteBody({
  initial,
  editable,
  meta,
  onChange,
  onPending,
}: {
  initial: { body: string; images: NoteImage[]; imageOffsets?: number[] };
  editable: boolean;
  meta?: ReactNode;
  onChange: (value: {
    body: string;
    images: NoteImage[];
    imageOffsets: number[];
  }) => void;
  onPending: (n: number) => void;
}) {
  const id = useId();
  const documentRef = useRef<NotePart[] | null>(null);
  if (documentRef.current === null)
    documentRef.current = createNoteDocument(initial);
  const [, redraw] = useReducer(value => value + 1, 0);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const caret = useRef<Caret | null>(null);
  const focusAfterRender = useRef<Caret | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const serial = useRef(0);
  const alive = useRef(true);
  const pendingCount = useRef(0);
  const callbacks = useRef({ onChange, onPending });
  callbacks.current = { onChange, onPending };
  const viewer = useImageViewer();
  const writing = editable && !reading;

  useEffect(() => {
    alive.current = true;
    callbacks.current.onPending(pendingCount.current);
    return () => {
      alive.current = false;
      if (pendingCount.current) callbacks.current.onPending(0);
    };
  }, []);

  // Layout focus happens only for deliberate structural actions, never keystrokes
  // or asynchronous image completions. Ordinary typing does not redraw this body.
  useLayoutEffect(() => {
    const target = focusAfterRender.current;
    if (!target || !writing) return;
    const field = fields.current.get(target.key);
    if (!field) return;
    focusAfterRender.current = null;
    field.focus({ preventScroll: true });
    field.setSelectionRange(target.start, target.end);
    caret.current = target;
    field.scrollIntoView?.({ block: "nearest" });
  });

  function publish() {
    const value: RecordNoteValue = serializeNoteDocument(documentRef.current!);
    callbacks.current.onChange(value);
  }

  function commit(parts: NotePart[]) {
    documentRef.current = parts;
    const pending = parts.filter(
      part => part.kind === "image" && part.phase === "pending"
    ).length;
    // Publish successful image data before reporting pending=0 to a save button.
    publish();
    if (pending !== pendingCount.current) {
      pendingCount.current = pending;
      callbacks.current.onPending(pending);
    }
    redraw();
  }

  function saveCaret(key: string, field: HTMLTextAreaElement) {
    caret.current = {
      key,
      start: field.selectionStart,
      end: field.selectionEnd,
    };
  }

  function updateText(key: string, body: string) {
    const part = documentRef.current!.find(part => part.key === key);
    if (part?.kind !== "text" || part.body === body) return;
    part.body = body;
    publish();
  }

  function processImage(slot: NoteImagePart) {
    const { key, attempt, file } = slot;
    if (!file) return;
    // Catch synchronous throws too; late completions of removed/retried slots
    // are ignored, and different batches cannot steal each other's position.
    void Promise.resolve()
      .then(() => fileToNoteImage(file))
      .then(
        image =>
          settle({ phase: "ready", image, file: undefined, error: undefined }),
        reason =>
          settle({
            phase: "failed",
            error:
              reason instanceof Error
                ? reason.message
                : tx("图片读不出来，换一张试试"),
          })
      );
    function settle(result: Partial<NoteImagePart>) {
      if (!alive.current) return;
      const current = documentRef.current!;
      const found = current.find(part => part.key === key);
      if (
        found?.kind !== "image" ||
        found.attempt !== attempt ||
        found.phase !== "pending"
      )
        return;
      commit(
        current.map(part => (part.key === key ? { ...found, ...result } : part))
      );
    }
  }

  function addImages(files: File[], position = caret.current) {
    if (!editable || !files.length) return;
    const current = documentRef.current!;
    const candidates = files.filter(file => file.type.startsWith("image/"));
    if (!candidates.length) {
      setError(tx("只能添加图片"));
      return;
    }
    // Failed placeholders also reserve capacity, so retry cannot exceed the cap.
    const room = Math.max(
      0,
      NOTE_IMAGE_LIMIT - current.filter(part => part.kind === "image").length
    );
    const take = candidates.slice(0, room);
    setError(
      candidates.length > room ? tx("最多 {0} 张图片", NOTE_IMAGE_LIMIT) : ""
    );
    if (!take.length) return;
    const text =
      current.find(
        part => part.kind === "text" && part.key === position?.key
      ) ?? current.findLast(part => part.kind === "text");
    if (!text || text.kind !== "text") return;
    const start =
      position?.key === text.key ? position.start : text.body.length;
    const end = position?.key === text.key ? position.end : text.body.length;
    const slots: NoteImagePart[] = take.map(file => ({
      kind: "image",
      key: `added:${++serial.current}`,
      phase: "pending",
      file,
      attempt: 1,
    }));
    focusAfterRender.current = {
      key: `text:${slots[slots.length - 1].key}`,
      start: 0,
      end: 0,
    };
    caret.current = focusAfterRender.current;
    commit(insertNoteImages(current, text.key, start, end, slots));
    slots.forEach(processImage);
  }

  function retryImage(key: string) {
    const found = documentRef.current!.find(part => part.key === key);
    if (found?.kind !== "image" || found.phase !== "failed" || !found.file)
      return;
    const slot: NoteImagePart = {
      ...found,
      phase: "pending",
      error: undefined,
      attempt: found.attempt + 1,
    };
    commit(documentRef.current!.map(part => (part.key === key ? slot : part)));
    processImage(slot);
  }

  function deleteImage(key: string) {
    const current = documentRef.current!;
    const index = current.findIndex(part => part.key === key);
    const before = current[index - 1];
    if (before?.kind === "text") {
      focusAfterRender.current = {
        key: before.key,
        start: before.body.length,
        end: before.body.length,
      };
      caret.current = focusAfterRender.current;
    }
    setError("");
    commit(removeNoteImage(current, key));
  }

  const parts = documentRef.current;
  const count = parts.filter(part => part.kind === "image").length;
  const ready = parts.flatMap(part => {
    if (part.kind !== "image" || part.phase !== "ready" || !part.image)
      return [];
    const src = safeNoteImageSource(part.image.src);
    return src ? [{ key: part.key, image: { ...part.image, src } }] : [];
  });
  const firstKey = parts[0].key;
  const lastTextKey =
    parts.findLast(part => part.kind === "text")?.key ?? firstKey;
  const showToolbar = Boolean(meta) || editable;
  return (
    <section className="w-full min-w-0" aria-label={tx("正文")}>
      {showToolbar && (
        <div className="mb-5 flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-paper/[0.07] pb-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {meta}
          </div>
          {editable && (
            <div className="-mr-2 flex shrink-0 items-center gap-0.5">
              {writing && (
                <button
                  type="button"
                  className={actionClass}
                  disabled={count >= NOTE_IMAGE_LIMIT}
                  title={
                    count >= NOTE_IMAGE_LIMIT
                      ? tx("最多 {0} 张图片", NOTE_IMAGE_LIMIT)
                      : tx("添加图片")
                  }
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => fileInput.current?.click()}
                >
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                  {tx("添加图片")}
                </button>
              )}
              <button
                type="button"
                className={cn(
                  actionClass,
                  reading &&
                    "bg-paper/[0.07] text-paper-2 hover:bg-paper/[0.11] hover:text-paper"
                )}
                aria-pressed={reading}
                onClick={() => {
                  if (reading)
                    focusAfterRender.current = caret.current ?? {
                      key: firstKey,
                      start: 0,
                      end: 0,
                    };
                  setReading(value => !value);
                }}
              >
                {reading ? (
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {reading ? tx("编辑") : tx("阅读")}
              </button>
            </div>
          )}
        </div>
      )}
      <div
        className="min-h-[260px] min-w-0"
        onClick={event => {
          if (!writing || event.target !== event.currentTarget) return;
          const field = fields.current.get(lastTextKey);
          if (!field) return;
          field.focus({ preventScroll: true });
          const end = field.value.length;
          field.setSelectionRange(end, end);
        }}
      >
        {parts.map((part, index) =>
          part.kind === "text" ? (
            writing ? (
              <NoteTextRun
                key={part.key}
                part={part}
                id={`${id}-${part.key}`}
                label={tx("正文")}
                placeholder={
                  parts.length === 1 ? tx("写点什么，或粘贴截图…") : undefined
                }
                last={index === parts.length - 1}
                register={(key, element) => {
                  if (element) fields.current.set(key, element);
                  else fields.current.delete(key);
                }}
                onInput={updateText}
                onCaret={saveCaret}
                onPaste={(event, key) => {
                  const files = clipboardImages(event);
                  // Match NoteImages: mixed webpage text+image clips paste as text.
                  if (
                    !files.length ||
                    event.clipboardData.getData("text/plain").trim()
                  )
                    return;
                  event.preventDefault();
                  // Do not let an outer form's NoteImages binding add these again.
                  event.stopPropagation();
                  saveCaret(key, event.currentTarget);
                  addImages(files);
                }}
              />
            ) : (
              <ReadText key={part.key} body={part.body} />
            )
          ) : (
            <figure
              key={part.key}
              className="relative my-3 w-fit max-w-full pr-9"
            >
              {part.phase === "ready" && part.image ? (
                <NotePicture
                  image={part.image}
                  label={tx(
                    "查看第 {0} 张图片",
                    parts
                      .slice(0, index + 1)
                      .filter(part => part.kind === "image").length
                  )}
                  onOpen={element =>
                    viewer.open(
                      ready.map(entry => entry.image),
                      ready.findIndex(entry => entry.key === part.key),
                      element
                    )
                  }
                />
              ) : part.phase === "pending" ? (
                <div
                  role="status"
                  className="flex min-h-20 items-center gap-2 rounded bg-paper/[0.025] px-3 text-xs text-paper-3"
                >
                  <Loader2
                    className="h-4 w-4 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  {tx("正在处理图片")}
                </div>
              ) : (
                <div className="flex min-h-20 flex-wrap items-center gap-2 rounded bg-paper/[0.025] px-3 py-2 text-xs text-paper-3">
                  <span role="alert">{part.error}</span>
                  {editable && (
                    <button
                      type="button"
                      className={actionClass}
                      onClick={() => retryImage(part.key)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      {tx("重试")}
                    </button>
                  )}
                </div>
              )}
              {writing && (
                <button
                  type="button"
                  aria-label={tx(
                    "删除第 {0} 张图片",
                    parts
                      .slice(0, index + 1)
                      .filter(part => part.kind === "image").length
                  )}
                  title={tx("删除")}
                  className="absolute right-0 top-0 grid h-8 w-8 place-items-center rounded text-paper-3 hover:bg-paper/[0.06] hover:text-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cinnabar-text/60"
                  onClick={() => deleteImage(part.key)}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </figure>
          )
        )}
      </div>
      {editable && (
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={NOTE_IMAGE_TYPES.join(",")}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={event => {
            addImages(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }}
        />
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-cinnabar-text">
          {error}
        </p>
      )}
      {viewer.node}
    </section>
  );
}
