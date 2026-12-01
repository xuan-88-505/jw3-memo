import { ChevronLeft, FolderOpen, Trash2 } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { InlineModal } from "@/components/common/overlay";
import { Btn, IconBtn, Segmented } from "@/components/common/ui";
import { ME_ID } from "@/data/seed";
import {
  isCurrentNoteDraft,
  noteDraft,
  visibleLinks,
  type NoteDraft,
  type SharedLink,
} from "@/data/links";
import { tx } from "@/lib/i18n";
import { canWriteRecordNote } from "@/lib/recordNotes";
import { useProto } from "@/state/store";
import { RecordNoteBody } from "./RecordNoteBody";

export type NoteLeaveGuard = MutableRefObject<
  ((leave: () => void) => void) | null
>;
export function RecordNotePage({
  link,
  onClose,
  guard,
}: {
  link?: SharedLink;
  onClose: (focusId?: string) => void;
  guard: NoteLeaveGuard;
}) {
  const { state, actions } = useProto();
  const [initial] = useState<NoteDraft>(() =>
    link
      ? noteDraft(link)
      : {
          title: "",
          body: "",
          images: [],
          list: "",
          visibility: state.team ? "team" : "private",
        }
  );
  const [draft, setDraft] = useState(initial);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [dialog, setDialog] = useState<"discard" | "delete" | null>(null);
  const leave = useRef<(() => void) | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const writable = canWriteRecordNote(state, link);
  const changed =
    draft.title !== initial.title ||
    draft.body !== initial.body ||
    draft.list !== initial.list ||
    draft.visibility !== initial.visibility ||
    draft.images.length !== initial.images.length ||
    draft.images.some(
      (im, i) =>
        im.id !== initial.images[i]?.id ||
        (draft.imageOffsets?.[i] ?? draft.body.length) !==
          (initial.imageOffsets?.[i] ?? initial.body.length)
    );
  const dirty = changed || pending > 0;
  const filled = Boolean(
    draft.title.trim() || draft.body.trim() || draft.images.length
  );
  const stale = useMemo(
    () => !!link && !isCurrentNoteDraft(initial, link),
    [initial, link]
  );
  const groups = [
    ...new Set(
      visibleLinks(state.links, ME_ID)
        .map(n => n.list?.trim())
        .filter((name): name is string => !!name)
    ),
  ];
  useLayoutEffect(() => {
    const ask = (cb: () => void) => {
      if (inFlight.current) return;
      if (!dirty) {
        cb();
        return;
      }
      leave.current = cb;
      setDialog("discard");
    };
    guard.current = ask;
    return () => {
      if (guard.current === ask) guard.current = null;
    };
  }, [dirty, guard]);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    el.scrollIntoView({ block: "start" });
    (
      el.querySelector<HTMLElement>(link ? "[data-note-title]" : "textarea") ??
      el.querySelector<HTMLElement>("button")
    )?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const fn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", fn);
    return () => window.removeEventListener("beforeunload", fn);
  }, [dirty]);
  const commit = async (remove = false) => {
    if (
      !writable ||
      inFlight.current ||
      (!remove && (!filled || pending || stale || (!!link && !changed)))
    )
      return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      if (remove && link) {
        if (await actions.deleteLink(link.id)) {
          onClose();
          return;
        }
      } else {
        const saved = await actions.saveRecordNote(link?.id ?? null, draft);
        if (saved) {
          onClose(saved);
          return;
        }
      }
      setError(tx("未能保存，笔记内容仍在此页"));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  const close = () => onClose(link?.id);
  return (
    <div
      ref={page}
      className="flex min-w-0 flex-1 flex-col"
      onKeyDown={e => {
        if (
          e.nativeEvent.isComposing ||
          e.nativeEvent.keyCode === 229 ||
          dialog
        )
          return;
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void commit();
        }
      }}
    >
      <header className="flex min-h-8 items-center justify-between gap-3 border-b border-paper/[0.08] pb-3.5">
        <button
          type="button"
          disabled={saving}
          onClick={() => guard.current?.(close)}
          aria-label={tx("返回笔记列表")}
          className="-ml-1.5 inline-flex h-8 items-center gap-1 rounded-md px-1.5 text-[13px] text-paper-2 hover:bg-paper/[0.06] hover:text-paper"
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
          {tx("笔记")}
        </button>
        {writable && (
          <div className="flex items-center gap-2">
            {link && (
              <IconBtn
                label={tx("删除笔记")}
                disabled={saving}
                onClick={() => setDialog("delete")}
              >
                <Trash2 className="h-4 w-4" />
              </IconBtn>
            )}
            <Btn
              variant="primary"
              disabled={
                saving ||
                !filled ||
                pending > 0 ||
                stale ||
                (!!link && !changed)
              }
              onClick={() => void commit()}
            >
              {saving ? tx("正在保存…") : tx("保存")}
            </Btn>
          </div>
        )}
      </header>
      <article
        aria-busy={saving}
        inert={saving}
        className="mx-auto w-full max-w-[780px] py-7"
      >
        {writable ? (
          <input
            data-note-title
            aria-label={tx("笔记标题")}
            value={draft.title}
            maxLength={160}
            onChange={e =>
              setDraft(current => ({ ...current, title: e.target.value }))
            }
            placeholder={tx("笔记标题")}
            className="w-full rounded-sm bg-transparent text-[24px] font-semibold leading-snug text-paper placeholder:text-paper-3/75 focus-visible:outline-cinnabar-text/60"
          />
        ) : (
          <h2 className="break-words text-[24px] font-semibold text-paper [overflow-wrap:anywhere]">
            {draft.title}
          </h2>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-paper-3">
          {(writable || draft.list) && (
            <label className="inline-flex min-w-0 items-center gap-1.5">
              <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {writable ? (
                <input
                  aria-label={tx("所属列表")}
                  placeholder={tx("添加到列表")}
                  title={tx("输入新列表名，或选择已有列表")}
                  maxLength={80}
                  list="record-note-lists"
                  value={draft.list}
                  onChange={e =>
                    setDraft(current => ({ ...current, list: e.target.value }))
                  }
                  className="h-7 w-36 rounded bg-transparent px-1 text-paper-2 placeholder:text-paper-3 hover:bg-paper/[0.04] focus-visible:outline-cinnabar-text/60"
                />
              ) : (
                <span>{draft.list}</span>
              )}
            </label>
          )}
          <datalist id="record-note-lists">
            {groups.map(g => (
              <option key={g} value={g} />
            ))}
          </datalist>
          {state.team &&
            (writable ? (
              <Segmented
                size="xs"
                label={tx("谁能看到")}
                value={draft.visibility}
                onChange={visibility =>
                  setDraft(current => ({ ...current, visibility }))
                }
                options={[
                  { value: "team", label: tx("亲友团") },
                  { value: "private", label: tx("仅自己") },
                ]}
              />
            ) : (
              <span>
                {draft.visibility === "team" ? tx("亲友团") : tx("仅自己")}
              </span>
            ))}
        </div>
        <div className="mt-5">
          <RecordNoteBody
            initial={initial}
            editable={writable}
            onChange={value => setDraft(current => ({ ...current, ...value }))}
            onPending={setPending}
          />
        </div>
        {(stale || error) && (
          <p role="alert" className="mt-3 text-[13px] text-cinnabar-text">
            {stale
              ? tx("这篇笔记已在别处修改，请复制需要保留的内容后重新打开")
              : error}
          </p>
        )}
      </article>
      <InlineModal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog === "delete" ? tx("删除笔记") : tx("有未保存的修改")}
        description={
          dialog === "delete"
            ? tx("删除「{0}」？", link?.title ?? "")
            : undefined
        }
        footer={
          <>
            <Btn variant="ghost" data-autofocus onClick={() => setDialog(null)}>
              {tx("取消")}
            </Btn>
            <Btn
              variant="danger"
              onClick={() => {
                if (dialog === "delete" && link && writable) {
                  void commit(true);
                } else if (dialog === "discard") {
                  leave.current?.();
                }
                setDialog(null);
              }}
            >
              {dialog === "delete" ? tx("删除") : tx("放弃修改")}
            </Btn>
          </>
        }
      />
    </div>
  );
}
