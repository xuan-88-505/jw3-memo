import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Btn } from "@/components/common/ui";
import { cn } from "@/lib/utils";
import { canEdit, isOnline, useProto } from "@/state/store";
import { SectionHeader } from "../shared";
import { BlacklistTab, type BlackEditing } from "./BlacklistTab";
import { RecordNoteList } from "./RecordNoteList";
import { RecordNotePage, type NoteLeaveGuard } from "./RecordNotePage";
import { canWriteRecordNote } from "@/lib/recordNotes";
import { RaidLogTab } from "./RaidLogTab";
import { ME_ID } from "@/data/seed";
import { visibleLinks } from "@/data/links";
import { tx } from "@/lib/i18n";

type Tab = "raid" | "black" | "links";

export function RecordsView({ noteGuard }: { noteGuard: NoteLeaveGuard }) {
  const { state } = useProto();
  const [tab, setTab] = useState<Tab>("raid");
  const [raidEditing, setRaidEditing] = useState<string | "new" | null>(null);
  const [blackEditing, setBlackEditing] = useState<BlackEditing>(null);
  const writable = canEdit(state) && isOnline(state);
  const lockReason = !canEdit(state)
    ? tx("只读成员不能修改")
    : !isOnline(state)
      ? tx("离线时不能修改")
      : undefined;

  const [editingNote, setEditingNote] = useState<{ id: string | null } | null>(
    null
  );
  const focusTarget = useRef<string | undefined>(undefined);
  const addRef = useRef<HTMLButtonElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const closeNote = (id?: string) => {
    focusTarget.current = id ?? "";
    setEditingNote(null);
  };
  useEffect(() => {
    if (editingNote || focusTarget.current === undefined) return;
    const id = focusTarget.current;
    focusTarget.current = undefined;
    const row =
      id &&
      Array.from(
        viewRef.current?.querySelectorAll<HTMLButtonElement>(
          "[data-record-note-id]"
        ) ?? []
      ).find(b => b.dataset.recordNoteId === id);
    (row || addRef.current)?.focus();
  }, [editingNote]);
  const readable = visibleLinks(state.links, ME_ID);
  if (editingNote) {
    const existing = readable.find(n => n.id === editingNote.id);
    if (editingNote.id !== null && !existing)
      return (
        <div>
          <p role="status" className="mb-4 text-paper-2">
            {tx("笔记已不可用")}
          </p>
          <Btn onClick={() => closeNote()}>{tx("返回笔记列表")}</Btn>
        </div>
      );
    return (
      <RecordNotePage
        key={editingNote.id ?? "new"}
        link={existing}
        guard={noteGuard}
        onClose={closeNote}
      />
    );
  }
  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: "raid", label: tx("打本"), count: state.raidLogs.length },
    { key: "black", label: tx("避雷"), count: state.blacklist.length },
    {
      key: "links",
      label: tx("笔记"),
      count: readable.length,
    },
  ];

  return (
    <div ref={viewRef} className="flex flex-1 flex-col">
      <SectionHeader
        title={tx("记录")}
        right={
          tab === "links" ? (
            <Btn
              variant="primary"
              size="sm"
              ref={addRef}
              icon={<Plus className="h-3.5 w-3.5" />}
              disabled={!canWriteRecordNote(state)}
              title={lockReason}
              onClick={() => setEditingNote({ id: null })}
            >
              {tx("添加")}
            </Btn>
          ) : (
            <Btn
              variant="primary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              disabled={!writable}
              title={lockReason}
              onClick={() =>
                tab === "raid"
                  ? setRaidEditing("new")
                  : setBlackEditing({ id: "new" })
              }
            >
              {tab === "raid" ? tx("记一笔") : tx("加入避雷")}
            </Btn>
          )
        }
      />
      <div
        role="tablist"
        aria-label={tx("记录类型")}
        className="mb-4 flex gap-5 border-b border-paper/[0.07]"
      >
        {tabs.map(t => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "relative h-9 text-[13.5px] transition-colors",
              tab === t.key
                ? "font-medium text-paper"
                : "text-paper-3 hover:text-paper-2"
            )}
          >
            {t.label}
            <span className="ml-1.5 text-[12px] font-normal tabular-nums text-paper-3">
              {t.count}
            </span>
            {tab === t.key && (
              <span
                className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-cinnabar"
                aria-hidden="true"
              />
            )}
          </button>
        ))}
      </div>
      {tab === "raid" ? (
        <RaidLogTab editingId={raidEditing} onEdit={setRaidEditing} />
      ) : tab === "black" ? (
        <BlacklistTab editing={blackEditing} onEdit={setBlackEditing} />
      ) : (
        <RecordNoteList onOpen={id => setEditingNote({ id })} />
      )}
    </div>
  );
}
