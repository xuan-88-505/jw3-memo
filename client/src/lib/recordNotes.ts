import { ME_ID } from "@/data/seed";
import {
  extractUrls,
  isCurrentNoteDraft,
  noteTitle,
  type LinkVisibility,
  type NoteDraft,
  type SharedLink,
} from "@/data/links";
import type { ProtoState } from "@/state/store";

type NoteState = Pick<ProtoState, "links" | "team" | "dataState" | "members">;

export function canWriteRecordNote(s: NoteState, link?: SharedLink): boolean {
  const role = s.members.find(m => m.id === ME_ID)?.role;
  return (
    (s.dataState === "normal" || s.dataState === "onboarding") &&
    (role === "admin" || role === "editor") &&
    (!link || link.by === ME_ID)
  );
}

/** 新建笔记默认仅自己可见，需要时再显式改为亲友团可见。 */
export function newNoteDraft(): NoteDraft {
  return {
    title: "",
    body: "",
    images: [],
    list: "",
    visibility: "private",
  };
}

/** 仅保留本人笔记并统一转为仅自己可见，防止退团、建团、入团或导入备份时误公开。 */
export function privatizeOwnLinks(links: SharedLink[]): SharedLink[] {
  return links
    .filter(l => l.by === ME_ID)
    .map(l =>
      l.visibility === "private" ? l : { ...l, visibility: "private" as const }
    );
}

/** 仅更新单条笔记的可见范围；不改 updatedAt，避免列表行跳位。 */
export function recordNoteVisibilityChange(
  s: NoteState,
  id: string,
  visibility: LinkVisibility
): { id: string; links: SharedLink[] } | null {
  if (visibility !== "team" && visibility !== "private") return null;
  if (!id || !canWriteRecordNote(s)) return null;
  const matches = s.links.filter(l => l.id === id);
  const existing = matches[0];
  if (matches.length !== 1 || !canWriteRecordNote(s, existing)) return null;
  if (!s.team && visibility === "team") return null;
  if (existing.visibility === visibility) return null;
  const saved: SharedLink = {
    ...existing,
    visibility,
  };
  return {
    id,
    links: s.links.map(l => (l.id === id ? saved : l)),
  };
}

/** 只验证可持久化的笔记字段；不截断正文、图片或列表名。 */
export function validNoteDraft(d: NoteDraft): boolean {
  if (
    !d ||
    typeof d.title !== "string" ||
    typeof d.body !== "string" ||
    typeof d.list !== "string" ||
    !Array.isArray(d.images) ||
    (d.visibility !== "team" && d.visibility !== "private")
  )
    return false;
  if (!d.title.trim() && !d.body.trim() && !d.images.length) return false;
  const ids = new Set<string>();
  for (const im of d.images) {
    if (
      !im ||
      typeof im.id !== "string" ||
      !im.id ||
      ids.has(im.id) ||
      typeof im.src !== "string" ||
      !im.src ||
      !Number.isFinite(im.w) ||
      im.w <= 0 ||
      !Number.isFinite(im.h) ||
      im.h <= 0
    )
      return false;
    ids.add(im.id);
  }
  return (
    d.imageOffsets === undefined ||
    (Array.isArray(d.imageOffsets) &&
      d.imageOffsets.length === d.images.length &&
      d.imageOffsets.every(
        n => Number.isInteger(n) && n >= 0 && n <= d.body.length
      ))
  );
}

/**
 * 保存时只接受 null 表示新建；空字符串、失效/重复 id 不会变成新建。
 * 创建 id 和时间由调用方提供，在 React 重放 updater 时保持不变。
 */
export function recordNoteChange(
  s: NoteState,
  id: string | null,
  draft: NoteDraft,
  createdId: string,
  at: string
): { id: string; links: SharedLink[] } | null {
  if (!validNoteDraft(draft) || !canWriteRecordNote(s)) return null;
  const matches = id === null ? [] : s.links.filter(l => l.id === id);
  const existing = matches[0];
  if (
    id !== null &&
    (matches.length !== 1 ||
      !canWriteRecordNote(s, existing) ||
      !isCurrentNoteDraft(draft, existing))
  )
    return null;
  const savedId = id === null ? createdId : id;
  if (!savedId || (id === null && s.links.some(l => l.id === savedId)))
    return null;
  const images = draft.images.map(im => ({ ...im }));
  const saved: SharedLink = {
    ...existing,
    id: savedId,
    title: noteTitle(draft),
    body: draft.body,
    images,
    list: draft.list.trim(),
    visibility: s.team ? draft.visibility : "private",
    // 旧读取方仍能看到正文、首张图和网址；新读取方以 body/images 为准。
    url: extractUrls(draft.body)[0] ?? "",
    note: draft.body || undefined,
    image: images[0],
    imageOffsets: draft.imageOffsets ? [...draft.imageOffsets] : undefined,
    by: existing?.by ?? ME_ID,
    at: existing?.at ?? at,
    updatedAt: at,
  };
  return {
    id: savedId,
    links: existing
      ? s.links.map(l => (l.id === savedId ? saved : l))
      : [saved, ...s.links],
  };
}
