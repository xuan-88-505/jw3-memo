import { describe, expect, it } from "vitest";
import {
  noteDraft,
  noteTitle,
  visibleLinks,
  type NoteDraft,
  type SharedLink,
} from "@/data/links";
import { parseData, serializeData, type ProtoState } from "@/state/store";
import {
  canWriteRecordNote,
  newNoteDraft,
  privatizeOwnLinks,
  recordNoteChange,
  recordNoteVisibilityChange,
  validNoteDraft,
} from "./recordNotes";
import { mergePersisted } from "./team/merge";

const at = "2026-12-01T12:00:00.000Z";
const image = { id: "im1", src: "data:image/webp;base64,AAAA", w: 200, h: 100 };
const old = (p: Partial<SharedLink> = {}): SharedLink => ({
  id: "legacy",
  url: "https://example.com/a",
  title: "原题",
  note: "原备注\n第二行",
  image,
  by: "me",
  at,
  visibility: "private",
  ...p,
});
const draft = (p: Partial<NoteDraft> = {}): NoteDraft => ({
  title: "",
  body: "正文第一行\n第二行",
  images: [],
  list: "",
  visibility: "private",
  ...p,
});
const state = (links: SharedLink[] = [], team: ProtoState["team"] = null) => ({
  links,
  team,
  dataState: "normal" as const,
  members: [{ id: "me", role: "admin" }] as ProtoState["members"],
});
const save = (
  s: Parameters<typeof recordNoteChange>[0],
  id: string | null,
  d: NoteDraft,
  newId = "new-id"
) => recordNoteChange(s, id, d, newId, at);

describe("记录笔记：兼容旧链接和图片", () => {
  it("旧标题、备注、网址、图片和权限进入草稿且互不共享可变对象", () => {
    const link = old();
    const d = noteDraft(link);
    expect(d).toMatchObject({
      title: link.title,
      body: `${link.note}\n\n${link.url}`,
      images: [image],
      list: "",
      visibility: "private",
    });
    d.images[0].w = 1;
    expect(link.image!.w).toBe(200);
    expect(noteDraft(old({ note: `说明 ${link.url}` })).body).toBe(
      `说明 ${link.url}`
    );
  });
  it("新正文（包括空正文）和多图优先，不重复拼接兼容字段", () => {
    const link = old({ body: "", images: [], list: "清单" });
    expect(noteDraft(link)).toMatchObject({
      body: "",
      images: [],
      list: "清单",
    });
    const mixed = old({ body: "甲😀乙", images: [image], imageOffsets: [3] });
    const d = noteDraft(mixed);
    expect(d.imageOffsets).toEqual([3]);
    d.imageOffsets![0] = 0;
    expect(mixed.imageOffsets).toEqual([3]);
  });
  it("未填标题时只派生已有正文或图片文案，空内容不造文案", () => {
    expect(noteTitle(draft({ title: "  自定  " }))).toBe("自定");
    expect(noteTitle(draft({ body: "\n  首行  \r\n第二行" }))).toBe("首行");
    expect(noteTitle(draft({ body: "", images: [image] }))).toBe("图片");
    expect(noteTitle(draft({ body: "" }))).toBe("");
  });
});

describe("记录笔记：创建和更新", () => {
  it("新建支持无标题、选填列表、多个同正文笔记，不合并成链接", () => {
    const d = draft({ list: "  周常  " });
    const first = save(state(), null, d)!;
    expect(first.id).toBe("new-id");
    expect(first.links[0]).toMatchObject({
      id: "new-id",
      title: "正文第一行",
      body: d.body,
      list: "周常",
      visibility: "private",
      by: "me",
      at,
    });
    const second = save(state(first.links), null, d, "another")!;
    expect(second.links.map(l => l.id)).toEqual(["another", "new-id"]);
    expect(save(state(), null, draft({ list: "   " }))!.links[0].list).toBe("");
  });
  it("个人状态不意外共享，团队中的本人可按选择切换可见范围", () => {
    expect(newNoteDraft().visibility).toBe("private");
    expect(
      save(state(), null, draft({ visibility: "team" }))!.links[0].visibility
    ).toBe("private");
    expect(
      save(
        state([], { name: "团", inviteCode: "" }),
        null,
        draft({ visibility: "team" })
      )!.links[0].visibility
    ).toBe("team");
    const own = old({ visibility: "private" });
    const updated = save(state([own], { name: "团", inviteCode: "" }), own.id, {
      ...noteDraft(own),
      visibility: "team",
    })!;
    expect(updated.links[0].visibility).toBe("team");
    expect(
      visibleLinks([old({ by: "other" }), updated.links[0]], "me")
    ).toEqual([updated.links[0]]);
  });
  it("快捷修改可见范围：支持双向切换、不改排序时间，拒绝个人态公开/他人/只读/离线", () => {
    const team = { name: "团", inviteCode: "" };
    const own = {
      ...old({ visibility: "private", updatedAt: at }),
      future: { kept: true },
    };
    const opened = recordNoteVisibilityChange(state([own], team), own.id, "team")!;
    expect(opened.id).toBe(own.id);
    expect(opened.links[0]).toMatchObject({
      id: own.id,
      visibility: "team",
      updatedAt: at,
      title: own.title,
      future: { kept: true },
    });
    expect(own.visibility).toBe("private");
    // 无变化直接返回 null，不重复写盘
    expect(
      recordNoteVisibilityChange(state(opened.links, team), own.id, "team")
    ).toBeNull();
    const closed = recordNoteVisibilityChange(
      state(opened.links, team),
      own.id,
      "private"
    )!;
    expect(closed.links[0].visibility).toBe("private");
    // 个人状态拒绝改为亲友团可见
    expect(recordNoteVisibilityChange(state([own]), own.id, "team")).toBeNull();
    // 非法值、缺失/重号 id、他人条目、只读、离线一律拒绝
    expect(
      recordNoteVisibilityChange(state([own], team), own.id, "public" as never)
    ).toBeNull();
    expect(
      recordNoteVisibilityChange(state([own], team), "missing", "team")
    ).toBeNull();
    expect(
      recordNoteVisibilityChange(state([own, own], team), own.id, "team")
    ).toBeNull();
    const others = old({ by: "other", visibility: "team" });
    expect(
      recordNoteVisibilityChange(state([others], team), others.id, "private")
    ).toBeNull();
    expect(
      recordNoteVisibilityChange(
        {
          ...state([own], team),
          members: [{ id: "me", role: "viewer" }] as ProtoState["members"],
        },
        own.id,
        "team"
      )
    ).toBeNull();
    expect(
      recordNoteVisibilityChange(
        { ...state([own], team), dataState: "offline" },
        own.id,
        "team"
      )
    ).toBeNull();
  });
  it("privatizeOwnLinks 仅保留本人笔记并统一转为仅自己可见，不修改原对象", () => {
    const mineTeam = {
      ...old({ id: "mine-team", by: "me", visibility: "team" }),
      future: { kept: true },
    };
    const minePrivate = old({ id: "mine-priv", by: "me", visibility: "private" });
    const otherTeam = old({ id: "other-team", by: "other", visibility: "team" });
    const otherPrivate = old({
      id: "other-priv",
      by: "other",
      visibility: "private",
    });
    const out = privatizeOwnLinks([
      mineTeam,
      minePrivate,
      otherTeam,
      otherPrivate,
    ]);
    expect(out.map(l => [l.id, l.visibility])).toEqual([
      ["mine-team", "private"],
      ["mine-priv", "private"],
    ]);
    expect(out[0]).toMatchObject({ future: { kept: true } });
    expect(mineTeam.visibility).toBe("team");
    expect(out[1]).toBe(minePrivate);
  });
  it("更新保留 id、创建人、创建时间、未知字段，不修改原对象", () => {
    const link = { ...old(), future: { kept: true } };
    const d = {
      ...noteDraft(link),
      title: "新题",
      body: "甲😀乙",
      images: [image, { ...image, id: "im2" }],
      imageOffsets: [1, 3],
    };
    const result = save(state([link]), link.id, d)!;
    expect(result.id).toBe(link.id);
    expect(result.links[0]).toMatchObject({
      id: link.id,
      by: link.by,
      at,
      title: "新题",
      body: d.body,
      images: d.images,
      imageOffsets: [1, 3],
      future: { kept: true },
    });
    result.links[0].images![0].w = 2;
    expect(d.images[0].w).toBe(200);
    expect(link.title).toBe("原题");
  });
  it("删除全部图片后旧 image 不复活，省略位置时恢复正文末尾", () => {
    const link = old({ body: "原文", images: [image], imageOffsets: [1] });
    const result = save(state([link]), link.id, {
      ...noteDraft(link),
      images: [],
      imageOffsets: undefined,
    })!;
    expect(result.links[0].image).toBeUndefined();
    expect(noteDraft(result.links[0]).images).toEqual([]);
    expect(noteDraft(result.links[0]).imageOffsets).toBeUndefined();
  });
  it("空白、错误权限、非法图片及 UTF-16 越界位置均拒绝", () => {
    for (const d of [
      draft({ body: " \n", list: "仅列表不是笔记" }),
      draft({ visibility: "public" as never }),
      draft({ images: [{ ...image, w: 0 }] }),
      draft({ images: [image, image] }),
      draft({ body: "😀", images: [image], imageOffsets: [3] }),
      draft({ images: [image], imageOffsets: [] }),
      draft({ images: [image], imageOffsets: [0.5] }),
      draft({ images: [image], imageOffsets: [-1] }),
    ])
      expect(save(state(), null, d)).toBeNull();
    expect(
      validNoteDraft(draft({ body: "😀", images: [image], imageOffsets: [2] }))
    ).toBe(true);
    expect(validNoteDraft(draft({ body: "", images: [image] }))).toBe(true);
    expect(validNoteDraft(draft({ body: "", title: "只有标题" }))).toBe(true);
  });
  it("不存在、空、重号 id 不会转成新建；新 id 碰撞也不覆盖", () => {
    const s = state([old()]);
    expect(save(s, "missing", draft())).toBeNull();
    expect(save(s, "", draft())).toBeNull();
    expect(save(state([old(), old()]), "legacy", draft())).toBeNull();
    expect(save(s, null, draft(), "legacy")).toBeNull();
    expect(s.links).toHaveLength(1);
  });
  it("其他成员的团队/私有笔记不能修改或删除；离线状态不写", () => {
    const viewer = {
      ...state([old()]),
      members: [{ id: "me", role: "viewer" }] as ProtoState["members"],
    };
    expect(canWriteRecordNote(viewer)).toBe(false);
    expect(save(viewer, null, draft())).toBeNull();
    expect(save(viewer, "legacy", noteDraft(old()))).toBeNull();
    for (const visibility of ["team", "private"] as const) {
      const link = old({ by: "other", visibility });
      expect(canWriteRecordNote(state([link]), link)).toBe(false);
      expect(save(state([link]), link.id, noteDraft(link))).toBeNull();
    }
    for (const dataState of ["offline", "loading", "error"] as const) {
      expect(
        save(
          { ...state(), dataState: dataState as ProtoState["dataState"] },
          null,
          draft()
        )
      ).toBeNull();
    }
  });
  it("对象展开保留编辑基线，拒绝同时修改及条目消失/身份偷换", () => {
    const original = old();
    const stale = { ...noteDraft(original), body: "我的草稿" };
    expect(
      save(state([{ ...original, note: "另一窗口已改" }]), original.id, stale)
    ).toBeNull();
    expect(save(state(), original.id, stale)).toBeNull();
    expect(
      save(state([old({ id: "other-id" })]), "other-id", stale)
    ).toBeNull();
    expect(
      save(state([original, old({ id: "unrelated" })]), original.id, stale)!
        .links[1].id
    ).toBe("unrelated");
  });
});

describe("记录笔记：持久化、导入导出、窗口合并", () => {
  it("旧格式不做破坏性迁移，新旧笔记所有字段往返不丢失", () => {
    const legacy = old();
    const saved = save(
      state(),
      null,
      draft({
        images: [image],
        body: "甲😀乙",
        imageOffsets: [3],
        list: "列表",
      })
    )!.links[0];
    const s = {
      ...state([legacy, saved]),
      notes: { char1: { text: "角色便签仍独立", at } },
    } as unknown as ProtoState;
    const raw = serializeData(s);
    const parsed = parseData(raw)!;
    expect(parsed.links).toEqual(s.links);
    expect(parsed.notes).toEqual(s.notes);
    expect(parsed.links![0]).not.toHaveProperty("body");
    expect(noteDraft(parsed.links![0]).body).toContain(legacy.url);
    expect(noteDraft(parsed.links![1]).imageOffsets).toEqual([3]);
    expect(parseData(serializeData(parsed as ProtoState))!.links).toEqual(
      s.links
    );
  });
  it("不同 id 的并发修改/新增按条目保留，不覆盖整份笔记集合", () => {
    const one = old({ id: "one", body: "一" });
    const two = old({ id: "two", body: "二" });
    const base = { links: [one, two] };
    const mine = { links: [{ ...one, body: "我的一" }, two] };
    const theirs = {
      links: [one, { ...two, body: "别处的二" }, old({ id: "three" })],
    };
    const out = mergePersisted(base, mine, theirs, new Set());
    expect((out.links as SharedLink[]).map(l => [l.id, l.body])).toEqual([
      ["one", "我的一"],
      ["two", "别处的二"],
      ["three", undefined],
    ]);
  });
});
