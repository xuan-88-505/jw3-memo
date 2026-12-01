import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import express from "express";
import { once } from "node:events";
import type { Server } from "node:http";
import type { EntityChange, EntityRecord } from "@shared/teamApi";
import {
  canWriteEntity,
  entityVisibility,
  parseEntityChange,
  visibleEntity,
  type EntityRow,
} from "../../../../server/team";
import type { NoteDraft, SharedLink } from "@/data/links";
import type { ProtoActions, ProtoState } from "@/state/store";
import { recordNoteChange } from "../recordNotes";
import { SITE_ORIGIN } from "../desktop";
import { newAccount, type Account } from "./account";
import { assetUrl, teamApi } from "./api";
import { createEngine } from "./TeamSync";
import {
  collectEntities,
  collectionsOf,
  hashJson,
  imagesOf,
  replaceImages,
} from "./mapping";
import {
  applyOps,
  buildChange,
  localizeImages,
  planPull,
  planPush,
  prepareJoin,
  prepareLeave,
  refreshUploadedNote,
} from "./sync";

const MY = "test-member";
const at = "2026-12-01T12:00:00.000Z";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
const png2 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAAC";
const im = (id: string, src = png) => ({ id, src, w: 1, h: 1 });
const note = (p: Partial<SharedLink> = {}): SharedLink => ({
  id: "record-note",
  url: "https://example.com",
  title: "题目",
  by: "me",
  at,
  visibility: "team",
  body: "甲😀乙\nhttps://example.com",
  note: "兼容备注",
  images: [im("one"), im("two", png2)],
  image: im("one"),
  list: "周常",
  imageOffsets: [1, 3],
  ...p,
});
const empty = () => ({
  characters: [],
  schemes: [],
  raidLogs: [],
  blacklist: [],
  links: [] as SharedLink[],
  loadouts: {},
  notes: {},
});
const acc = () => ({ shadow: {}, rejected: {} });

// 只在 127.0.0.1 临时端口工作，不读取 DATABASE_URL、不调用任何现有数据库或对象存储。
// 复用实际服务端解析、JSON dataJson、可见性/拥有者规则；不模拟数据库 SQL。
let server: Server;
let base = "";
let rows: Map<string, EntityRow>;
let uploads: Uint8Array[];
let pushes: EntityChange[][];
let onUpload: (() => void) | undefined;
let failUpload = false;

beforeAll(async () => {
  const app = express();
  app.post(
    "/api/team/files",
    express.raw({ type: "*/*", limit: "2mb" }),
    (req, res) => {
      uploads.push(new Uint8Array(req.body));
      onUpload?.();
      if (failUpload)
        return void res
          .status(413)
          .json({ error: "too_large", message: "图片太大" });
      res
        .status(201)
        .json({ src: `/manus-storage/test-only/${uploads.length}.png` });
    }
  );
  app.post("/api/team/push", express.json(), (req, res) => {
    const changes = req.body.changes as EntityChange[];
    pushes.push(changes);
    const results = changes.map(change => {
      const parsed = parseEntityChange(change);
      if (!parsed.ok) return parsed;
      const c = parsed.value;
      const existing = rows.get(c.id);
      if (
        !canWriteEntity({
          kind: c.kind,
          role: "viewer",
          actorId: MY,
          existing: existing ?? null,
          deleted: c.deleted,
        })
      )
        return {
          kind: c.kind,
          id: c.id,
          ok: false,
          error: "forbidden",
          message: "没有权限",
        };
      const row: EntityRow = {
        kind: c.kind,
        entityId: c.id,
        ownerId: existing?.ownerId ?? MY,
        visibility: entityVisibility(c.kind, c.visibility),
        version: (existing?.version ?? 0) + 1,
        data: c.dataJson,
        deleted: c.deleted,
        seq: (existing?.seq ?? 1) + 1,
        updatedBy: MY,
        updatedAt: new Date(at),
      };
      rows.set(c.id, row);
      return {
        kind: c.kind,
        id: c.id,
        ok: true,
        version: row.version,
        seq: row.seq,
      };
    });
    res.json({ results, seq: 1 + results.filter(r => r.ok).length });
  });
  app.get("/api/team/sync", (req, res) => {
    const viewer =
      req.headers.authorization === "Bearer other-test-member" ? "other" : MY;
    res.json({
      seq: 2,
      team: { id: "test-team", name: "测试团", inviteCode: null },
      me: { memberId: viewer, role: "viewer", nickname: "测试" },
      members: [],
      entities: [...rows.values()].flatMap(row => {
        const r = visibleEntity(row, viewer, req.query.since !== "0");
        return r ? [r] : [];
      }),
    });
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("本机测试端口不可用");
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
});
beforeEach(() => {
  rows = new Map();
  uploads = [];
  pushes = [];
  onUpload = undefined;
  failUpload = false;
  const values = new Map([["tongdiao.apiBase", base]]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});
afterEach(() => vi.unstubAllGlobals());

function harness(link = note()) {
  let state = {
    ...empty(),
    links: [link],
    team: { name: "测试团", inviteCode: "" },
    members: [{ id: "me", role: "editor" }],
    dataState: "normal",
  } as unknown as ProtoState;
  let account: Account | null = {
    ...newAccount("test-token", MY, "test-team"),
    seq: 1,
  };
  const toast = vi.fn();
  const actions = {
    toast,
    applyTeam: (fn: (s: ProtoState) => Partial<ProtoState>) => {
      state = { ...state, ...fn(state) };
    },
    setDataState: (dataState: ProtoState["dataState"]) => {
      state = { ...state, dataState };
    },
  } as unknown as ProtoActions;
  const engine = createEngine({
    state: () => state,
    actions: () => actions,
    account: () => account,
    saveAccount: a => {
      account = a;
    },
    setUsername: vi.fn(),
    setStatus: vi.fn(),
  });
  return {
    engine,
    state: () => state,
    account: () => account,
    toast,
    change: (fn: (s: ProtoState) => Partial<ProtoState>) =>
      actions.applyTeam(fn),
  };
}

describe("记录笔记：真实客户端请求 → 本机内存协议 → 拉取往返", () => {
  it("多图先二进制上传，JSON 只有相对引用；所有笔记字段实际往返保留", async () => {
    const h = harness();
    try {
      await h.engine.run("push", { force: true });
      expect(uploads).toHaveLength(2); // 首图兼容 image 和 images 引用，只上传一次。
      expect([...uploads[0].slice(0, 8)]).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ]);
      expect(pushes).toHaveLength(1);
      expect(JSON.stringify(pushes)).not.toContain("base64");
      const stored = JSON.parse(rows.get("record-note")!.data) as SharedLink;
      expect(stored).toMatchObject({
        body: note().body,
        note: "兼容备注",
        title: "题目",
        list: "周常",
        imageOffsets: [1, 3],
        by: MY,
      });
      expect(stored.images!.map(i => i.src)).toEqual([
        "/manus-storage/test-only/1.png",
        "/manus-storage/test-only/2.png",
      ]);
      expect(stored.image!.src).toBe(stored.images![0].src);
      expect(h.state().links[0].images![1].src).toBe(
        `${base}/manus-storage/test-only/2.png`
      );
      expect(h.account()!.shadow["link:record-note"].h).toBe(
        hashJson(h.state().links[0])
      );
      const received = await teamApi.sync("test-token", 0);
      const plan = planPull(
        empty(),
        acc(),
        received.entities,
        MY,
        true,
        new Set(["me"])
      );
      const local = { ...empty(), ...applyOps(empty(), plan.ops) };
      expect(local.links[0]).toMatchObject({
        id: "record-note",
        by: "me",
        body: stored.body,
        note: stored.note,
        list: stored.list,
        imageOffsets: [1, 3],
      });
      expect(local.links[0].images!.map(i => i.src)).toEqual(
        stored.images!.map(i => assetUrl(i.src))
      );
      expect(
        planPush(local, { shadow: plan.shadow, rejected: {} }, MY, "editor").out
      ).toEqual([]);
    } finally {
      h.engine.dispose();
    }
  });
  it("上传期间修改正文和权限，只发送最新私有笔记；别人收不到内容", async () => {
    const h = harness();
    onUpload = () =>
      h.change(s => ({
        links: s.links.map(l => ({
          ...l,
          body: "已改成私有",
          visibility: "private",
        })),
      }));
    try {
      await h.engine.run("push", { force: true });
      expect(pushes[0][0].visibility).toBe("private");
      expect((pushes[0][0].data as SharedLink).body).toBe("已改成私有");
      expect((await teamApi.sync("other-test-member", 0)).entities).toEqual([]);
      const tombstone = (await teamApi.sync("other-test-member", 1))
        .entities[0];
      expect(tombstone).toMatchObject({ id: "record-note", deleted: true });
      expect(tombstone).not.toHaveProperty("data");
    } finally {
      h.engine.dispose();
    }
  });
  it("上传期间条目被删除，不误重新创建；失败的图不会内嵌到 JSON", async () => {
    const deleted = harness();
    onUpload = () => deleted.change(() => ({ links: [] }));
    try {
      await deleted.engine.run("push", { force: true });
      expect(pushes).toEqual([]);
      expect(rows.size).toBe(0);
    } finally {
      deleted.engine.dispose();
    }
    onUpload = undefined;
    failUpload = true;
    const failed = harness();
    try {
      await failed.engine.run("push", { force: true });
      expect(pushes).toEqual([]);
      expect(failed.state().links[0].images![0].src).toBe(png);
      expect(failed.account()!.rejected["link:record-note"]).toBeTruthy();
      expect(failed.toast).toHaveBeenCalled();
    } finally {
      failed.engine.dispose();
    }
  });
  it("上传过程中新增图片，会在下一轮先上传，不发送新图的 base64", async () => {
    const h = harness(note({ images: [im("one")], imageOffsets: [1] }));
    onUpload = () => {
      if (uploads.length === 1)
        h.change(s => ({
          links: s.links.map(l => ({
            ...l,
            images: [...l.images!, im("two", png2)],
            imageOffsets: [1, 3],
          })),
        }));
    };
    try {
      await h.engine.run("push", { force: true });
      expect(uploads).toHaveLength(2);
      expect(pushes).toHaveLength(1);
      expect(JSON.stringify(pushes)).not.toContain("base64");
      expect((pushes[0][0].data as SharedLink).images).toHaveLength(2);
    } finally {
      h.engine.dispose();
    }
  });
});

describe("记录笔记：映射和协议信任边界", () => {
  it("新旧图片引用同时替换，未知字段/正文/位置不被改写", () => {
    const original = note({ future: "保留" } as Partial<SharedLink>);
    const mapping = new Map([
      [png, "/manus-storage/a.png"],
      [png2, "/manus-storage/b.png"],
    ]);
    const changed = replaceImages("link", original, mapping) as SharedLink;
    expect(changed.image!.src).toBe("/manus-storage/a.png");
    expect(changed.images!.map(i => i.src)).toEqual([
      "/manus-storage/a.png",
      "/manus-storage/b.png",
    ]);
    expect(changed.body).toBe(original.body);
    expect(changed.imageOffsets).toEqual([1, 3]);
    expect(changed).toHaveProperty("future", "保留");
    expect(original.images![0].src).toBe(png);
    expect(imagesOf("link", note({ images: undefined }))).toEqual([png]);
    const localized = localizeImages("link", changed) as SharedLink;
    expect(localized.images![0].src).toBe(`${base}/manus-storage/a.png`);
    expect(
      (buildChange("link", changed.id, localized, 2, MY).data as SharedLink)
        .images![0].src
    ).toBe("/manus-storage/a.png");
  });
  it("外层 id、创建人及权限可信，内容里伪造字段不改变条目身份", () => {
    const remote: EntityRecord = {
      kind: "link",
      id: "outer-id",
      ownerId: "other",
      visibility: "private",
      version: 2,
      deleted: false,
      updatedBy: "other",
      updatedAt: at,
      seq: 2,
      data: note({ id: "forged-id", by: MY, visibility: "team", images: [] }),
    };
    const plan = planPull(
      empty(),
      acc(),
      [remote],
      MY,
      true,
      new Set(["me", "other"])
    );
    const local = { ...empty(), ...applyOps(empty(), plan.ops) };
    expect(local.links[0]).toMatchObject({
      id: "outer-id",
      by: "other",
      visibility: "private",
    });
    expect(
      planPush(local, { shadow: plan.shadow, rejected: {} }, MY, "admin").out
    ).toEqual([]);
    const applied = applyOps(empty(), [
      { kind: "link", id: "bound", data: note({ id: "untrusted" }) },
    ]);
    expect(applied.links![0].id).toBe("bound");
  });
  it("仅标题/正文/多图笔记仍用 link 同步，加入/退出保留自己的私有内容", () => {
    const d: NoteDraft = {
      title: "",
      body: "没有网址",
      images: [im("one")],
      list: "",
      visibility: "private",
    };
    const saved = recordNoteChange(
      {
        ...empty(),
        team: null,
        dataState: "normal",
        members: [{ id: "me", role: "editor" }] as ProtoState["members"],
      },
      null,
      d,
      "new",
      at
    )!;
    const c = {
      ...empty(),
      links: [...saved.links, note({ id: "other", by: "other" })],
    };
    expect([...collectEntities(c).keys()]).toEqual(["link:new", "link:other"]);
    expect(planPush(c, acc(), MY, "editor").out.map(o => o.key)).toEqual([
      "link:new",
    ]);
    expect(planPush(c, acc(), MY, "viewer").out).toEqual([]);
    expect(prepareJoin(c).collections.links).toEqual(saved.links);
    expect(prepareLeave(c, null).links).toEqual(saved.links);
    const outgoing = planPush(c, acc(), MY, "editor").out[0];
    expect(
      refreshUploadedNote(outgoing, { ...c, links: [] }, new Map(), MY)
    ).toBeNull();
  });
});
