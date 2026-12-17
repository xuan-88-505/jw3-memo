import { ChevronDown, FileText, Lock, Users } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ME_ID } from "@/data/seed";
import {
  visibleLinks,
  type LinkVisibility,
  type SharedLink,
} from "@/data/links";
import { absoluteTime, relativeTime } from "@/lib/format";
import { tx } from "@/lib/i18n";
import { canWriteRecordNote } from "@/lib/recordNotes";
import { cn } from "@/lib/utils";
import { isSolo, memberName, useProto } from "@/state/store";
import { safeNoteImageSource } from "./RecordNoteBody.model";
import { EmptyState } from "../shared";
import { NoteVisibilityMenu } from "./NoteVisibilityMenu";

function NoteVisibilityControl({
  link,
  teamName,
  writable,
}: {
  link: SharedLink;
  teamName: string;
  writable: boolean;
}) {
  const { actions } = useProto();
  const effective: LinkVisibility = link.visibility;
  const isTeam = effective === "team";
  const shortLabel = isTeam ? tx("亲友团") : tx("仅自己");
  const fullLabel = isTeam ? tx("亲友团可见") : tx("仅自己可见");

  if (!writable) {
    return (
      <span
        data-note-visibility={link.id}
        data-visibility={effective}
        title={isTeam ? tx("「{0}」成员都能看到", teamName) : fullLabel}
        className={cn(
          "inline-flex h-6 min-w-[6rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[11.5px]",
          isTeam ? "bg-jade/[0.11] text-jade" : "text-paper-3"
        )}
      >
        {isTeam ? (
          <Users className="h-3 w-3 shrink-0" aria-hidden="true" />
        ) : (
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 text-left">{shortLabel}</span>
        <span className="h-3 w-3 shrink-0" aria-hidden="true" />
      </span>
    );
  }

  return (
    <NoteVisibilityMenu
      variant="row"
      noteId={link.id}
      value={effective}
      teamName={teamName}
      onChange={async next => {
        await actions.setRecordNoteVisibility(link.id, next);
      }}
    />
  );
}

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
  const inTeam = !!state.team;
  const teamName = state.team?.name || tx("亲友团");
  const writable = inTeam && canWriteRecordNote(state, link);
  return (
    <li className="row-pill group flex w-full min-w-0 items-center gap-2.5">
      <button
        type="button"
        data-record-note-id={link.id}
        onClick={() => onOpen(link.id)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-3 text-left focus-visible:outline-cinnabar-text"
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
        {!isSolo(state) && (
          <span className="max-w-20 shrink-0 truncate text-[12px] text-paper-3">
            {memberName(state, link.by)}
          </span>
        )}
        <time
          dateTime={date}
          title={absoluteTime(date)}
          className="min-w-12 shrink-0 text-right text-[12px] tabular-nums text-paper-3"
        >
          {relativeTime(date)}
        </time>
      </button>
      {inTeam && (
        <NoteVisibilityControl
          link={link}
          teamName={teamName}
          writable={writable}
        />
      )}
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
  const [visFilter, setVisFilter] = useState<"all" | LinkVisibility>("all");
  const notes = visibleLinks(state.links, ME_ID).sort((a, b) =>
    (b.updatedAt || b.at).localeCompare(a.updatedAt || a.at)
  );
  const inTeam = !!state.team;
  const privateCount = notes.filter(n => n.visibility === "private").length;
  const teamCount = notes.length - privateCount;
  const showFilter = inTeam && privateCount > 0 && teamCount > 0;
  useEffect(() => {
    if (!showFilter && visFilter !== "all") setVisFilter("all");
  }, [showFilter, visFilter]);
  if (!notes.length)
    return <EmptyState icon="pigeon" title={tx("还没有笔记")} />;
  const activeFilter = showFilter ? visFilter : "all";
  const filtered =
    activeFilter === "all"
      ? notes
      : notes.filter(n => n.visibility === activeFilter);
  const groups = new Map<string, SharedLink[]>();
  for (const note of filtered) {
    const name = (note.list ?? "").trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(note);
  }
  const grouped = groups.size > 1 || !groups.has("");
  const filterItems: {
    key: "all" | LinkVisibility;
    label: string;
    count: number;
  }[] = [
    { key: "all", label: tx("全部"), count: notes.length },
    { key: "private", label: tx("仅自己"), count: privateCount },
    { key: "team", label: tx("亲友团"), count: teamCount },
  ];
  return (
    <div className="space-y-5">
      {showFilter && (
        <div
          role="radiogroup"
          aria-label={tx("按可见范围筛选")}
          className="-mt-1 flex items-center gap-1"
        >
          {filterItems.map(it => {
            const active = activeFilter === it.key;
            return (
              <button
                key={it.key}
                type="button"
                role="radio"
                aria-checked={active}
                data-note-filter={it.key}
                onClick={() => setVisFilter(it.key)}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[12px] transition-colors focus-visible:outline-cinnabar-text",
                  active
                    ? it.key === "team"
                      ? "bg-jade/[0.14] font-medium text-jade"
                      : "bg-paper/[0.09] font-medium text-paper"
                    : "text-paper-3 hover:bg-paper/[0.05] hover:text-paper-2"
                )}
              >
                <span>{it.label}</span>
                <span className="tabular-nums opacity-70">{it.count}</span>
              </button>
            );
          })}
        </div>
      )}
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
