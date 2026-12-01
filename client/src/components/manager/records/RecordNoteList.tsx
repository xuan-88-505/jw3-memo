import { FileText, ChevronDown, Lock } from "lucide-react";
import { useId, useState } from "react";
import { ME_ID } from "@/data/seed";
import { visibleLinks, type SharedLink } from "@/data/links";
import { absoluteTime, relativeTime } from "@/lib/format";
import { tx } from "@/lib/i18n";
import { isSolo, memberName, useProto } from "@/state/store";
import { safeNoteImageSource } from "./RecordNoteBody.model";
import { EmptyState } from "../shared";

function NoteRow({
  link,
  onOpen,
}: {
  link: SharedLink;
  onOpen: (id: string) => void;
}) {
  const { state } = useProto();
  const img = link.images?.[0] ?? link.image;
  const thumb = img && safeNoteImageSource(img.src);
  const date = link.updatedAt || link.at;
  const text = (link.body ?? (link.note || link.url)).trim();
  const preview = text
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  if (preview[0] === link.title) preview.shift();
  const subtitle = preview.join(" · ") || (img ? tx("图片") : "");
  return (
    <li className="border-b border-paper/[0.06] last:border-0">
      <button
        type="button"
        data-record-note-id={link.id}
        onClick={() => onOpen(link.id)}
        className="row-pill group flex w-full min-w-0 items-center gap-3 rounded-lg py-3 text-left focus-visible:outline-cinnabar-text"
      >
        {thumb ? (
          <img
            src={thumb}
            alt=""
            loading="lazy"
            className="h-8 w-8 shrink-0 rounded-md object-cover"
          />
        ) : (
          <FileText
            aria-hidden="true"
            className="mx-1.5 h-5 w-5 shrink-0 text-paper-3"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium text-paper [overflow-wrap:anywhere]">
            {link.title}
          </span>
          {subtitle && (
            <span
              title={subtitle}
              className="mt-0.5 block truncate text-[12px] text-paper-3"
            >
              {subtitle}
            </span>
          )}
        </span>
        {link.visibility === "private" && state.team && (
          <Lock
            role="img"
            aria-label={tx("仅自己可见")}
            className="h-3.5 w-3.5 shrink-0 text-paper-3"
          />
        )}
        {!isSolo(state) && (
          <span className="max-w-20 shrink-0 truncate text-[12px] text-paper-3">
            {memberName(state, link.by)}
          </span>
        )}
        <time
          dateTime={date}
          title={absoluteTime(date)}
          className="shrink-0 text-[12px] tabular-nums text-paper-3"
        >
          {relativeTime(date)}
        </time>
      </button>
    </li>
  );
}
function ListGroup({
  name,
  items,
  grouped,
  onOpen,
}: {
  name: string;
  items: SharedLink[];
  grouped: boolean;
  onOpen: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const id = useId();
  return (
    <section>
      {grouped && (
        <h3>
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={id}
            onClick={() => setCollapsed(!collapsed)}
            className="mb-1 inline-flex max-w-full items-center gap-2 rounded py-1.5 text-left text-[12.5px] font-medium text-paper-2 hover:text-paper"
          >
            <ChevronDown
              aria-hidden="true"
              className={
                "h-3.5 w-3.5 shrink-0 " + (collapsed ? "-rotate-90" : "")
              }
            />
            <span className="break-words [overflow-wrap:anywhere]">
              {name || tx("未分组")}
            </span>
            <span className="font-normal tabular-nums text-paper-3">
              {items.length}
            </span>
          </button>
        </h3>
      )}
      <ul id={id} hidden={grouped && collapsed} aria-label={name || tx("笔记")}>
        {items.map(link => (
          <NoteRow key={link.id} link={link} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}
export function RecordNoteList({ onOpen }: { onOpen: (id: string) => void }) {
  const { state } = useProto();
  const notes = visibleLinks(state.links, ME_ID).sort((a, b) =>
    (b.updatedAt || b.at).localeCompare(a.updatedAt || a.at)
  );
  if (!notes.length)
    return <EmptyState icon="pigeon" title={tx("还没有笔记")} />;
  const groups = new Map<string, SharedLink[]>();
  for (const note of notes) {
    const name = (note.list ?? "").trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(note);
  }
  const grouped = groups.size > 1 || !groups.has("");
  return (
    <div className="space-y-5">
      {Array.from(groups, ([name, items]) => (
        <ListGroup
          key={name}
          name={name}
          items={items}
          grouped={grouped}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
