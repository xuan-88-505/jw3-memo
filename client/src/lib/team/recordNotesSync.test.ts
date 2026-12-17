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
let logoutCalls: string[];
let onUpload: (() => void) | undefined;
let failUpload = false;
let pushMode: "ok" | "forbidden" | "server_error" | "unauthorized" = "ok";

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
    if (pushMode === "unauthorized") {
      return void res
        .status(401)
        .json({ error: "unauthorized", message: "登录已失效" });
    }
    if (pushMode === "server_error") {
      return void res
        .status(500)
        .json({ error: "server_error", message: "服务器暂时不可用" });
    }
    const results = changes.map(change => {
      const parsed = parseEntityChange(change);
      if (!parsed.ok) return parsed;
      const c = parsed.value;
      const existing = rows.get(c.id);
      if (
        pushMode === "forbidden" ||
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
  app.post("/api/team/logout", (req, res) => {
    logoutCalls.push(String(req.headers.authorization ?? ""));
    res.json({ ok: true });
  });
  app.post("/api/team/create", express.json(), (_req, res) => {
    res.status(201).json({
      token: "new-team-token",
      memberId: MY,
      team: { id: "new-team", name: "新亲友团", inviteCode: "NEWCODE" },
      members: [
        {
          id: MY,
          nickname: "测试",
          role: "admin",
          color: "#9a4a3c",
          avatar: null,
          joinedAt: at,
        },
      ],
    });
  });
  app.get("/api/team/sync", (req, res) => {
    const viewer =
      req.headers.authorization === "Bearer other-test-member" ? "other" : MY;
    const isNewTeam = req.headers.authorization === "Bearer new-team-token";
    res.json({
      seq: 2,
      team: {
        id: isNewTeam ? "new-team" : "test-team",
        name: isNewTeam ? "新亲友团" : "测试团",
        inviteCode: isNewTeam ? "NEWCODE" : null,
      },
      me: {
        memberId: viewer,
        role: isNewTeam ? "admin" : "viewer",
        nickname: "测试",
      },
      members: isNewTeam
        ? [
            {
              id: MY,
              nickname: "测试",
              role: "admin",
              color: "#9a4a3c",
              avatar: null,
              joinedAt: at,
            },
          ]
        : [],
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
  logoutCalls = [];
  onUpload = undefined;
  failUpload = false;
  pushMode = "ok";
  const values = new Map([["tongdiao.apiBase", base]]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  });
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});
afterEach(() => vi.unstubAllGlobals());

function harness(
  linkOrLinks: SharedLink | SharedLink[] = note(),
  opts: { signedIn?: boolean } = {}
) {
  const links = Array.isArray(linkOrLinks) ? linkOrLinks : [linkOrLinks];
  const signedIn = opts.signedIn ?? true;
  let state = {
    ...empty(),
    links,
    team: signedIn ? { name: "测试团", inviteCode: "" } : null,
    members: [{ id: "me", role: "editor" }],
    dataState: "normal",
  } as unknown as ProtoState;
  let account: Account | null = signedIn
    ? {
        ...newAccount("test-token", MY, "test-team"),
        seq: 1,
      }
    : null;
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
  it("新建默认仅自己可见，改为亲友团可见后团员可见，改回仅自己后团员收到移除记录", async () => {
    const h = harness(note({ visibility: "private", images: [], image: undefined, imageOffsets: undefined }));
    try {
      await h.engine.run("push", { force: true });
      expect(rows.get("record-note")!.visibility).toBe("private");
      expect((await teamApi.sync("other-test-member", 0)).entities).toEqual([]);

      // 改为亲友团可见并推送
      h.change(s => ({
        links: s.links.map(l => ({ ...l, visibility: "team" })),
      }));
      await h.engine.run("push", { force: true });
      expect(rows.get("record-note")!.visibility).toBe("team");
      const shared = (await teamApi.sync("other-test-member", 0)).entities;
      expect(shared).toHaveLength(1);
      expect(shared[0]).toMatchObject({
        id: "record-note",
        visibility: "team",
        deleted: false,
      });

      // 再改回仅自己可见并推送，其他团员全量看不到、增量收到 deleted tombstone
      h.change(s => ({
        links: s.links.map(l => ({ ...l, visibility: "private" })),
      }));
      await h.engine.run("push", { force: true });
      expect(rows.get("record-note")!.visibility).toBe("private");
      expect((await teamApi.sync("other-test-member", 0)).entities).toEqual([]);
      const removed = (await teamApi.sync("other-test-member", 1)).entities[0];
      expect(removed).toMatchObject({ id: "record-note", deleted: true });
      expect(removed).not.toHaveProperty("data");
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
  it("退团可选收回公开笔记：先推送私密并向团员发出移除记录，再退出登录", async () => {
    const shared = note({
      id: "shared",
      by: "me",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const priv = note({
      id: "priv",
      by: "me",
      visibility: "private",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const other = note({
      id: "other",
      by: "other",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const h = harness([shared, priv, other]);
    try {
      await h.engine.run("push", { force: true });
      expect(rows.get("shared")!.visibility).toBe("team");
      expect((await teamApi.sync("other-test-member", 0)).entities).toHaveLength(
        1
      );

      const res = await h.engine.logout({ retractNotes: true });
      expect(res).toEqual({ retracted: 1 });
      expect(rows.get("shared")!.visibility).toBe("private");
      expect((await teamApi.sync("other-test-member", 0)).entities).toEqual([]);
      const removed = (await teamApi.sync("other-test-member", 1)).entities[0];
      expect(removed).toMatchObject({ id: "shared", deleted: true });
      expect(removed).not.toHaveProperty("data");
      expect(logoutCalls).toEqual(["Bearer test-token"]);
      expect(h.account()).toBeNull();
      expect(h.state().team).toBeNull();
      expect(h.state().links.map(l => [l.id, l.visibility])).toEqual([
        ["shared", "private"],
        ["priv", "private"],
      ]);
    } finally {
      h.engine.dispose();
    }
  });
  it("退团收回失败（无权限或服务端异常）时回滚公开状态并保留登录态，不调用 logout", async () => {
    const shared = note({
      id: "shared",
      by: "me",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const h = harness([shared]);
    try {
      await h.engine.run("push", { force: true });
      expect(rows.get("shared")!.visibility).toBe("team");

      pushMode = "forbidden";
      await expect(
        h.engine.logout({ retractNotes: true })
      ).rejects.toThrow("未能收回团内公开笔记");
      expect(h.account()).not.toBeNull();
      expect(h.state().team).not.toBeNull();
      expect(h.state().links[0].visibility).toBe("team");
      expect(rows.get("shared")!.visibility).toBe("team");
      expect(logoutCalls).toEqual([]);

      pushMode = "server_error";
      await expect(
        h.engine.logout({ retractNotes: true })
      ).rejects.toThrow("未能收回团内公开笔记");
      expect(h.account()).not.toBeNull();
      expect(h.state().links[0].visibility).toBe("team");
      expect(logoutCalls).toEqual([]);
    } finally {
      h.engine.dispose();
    }
  });
  it("退团收回途中若令牌已失效（401），按失效退出处理并返回 expired 避免重复成功提示", async () => {
    const shared = note({
      id: "shared",
      by: "me",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const h = harness([shared]);
    try {
      await h.engine.run("push", { force: true });
      pushMode = "unauthorized";
      const res = await h.engine.logout({ retractNotes: true });
      expect(res).toEqual({ retracted: 0, expired: true });
      expect(h.account()).toBeNull();
      expect(h.state().team).toBeNull();
      expect(h.state().links[0].visibility).toBe("private");
      expect(h.toast).toHaveBeenCalledWith(
        "manager",
        "error",
        expect.stringContaining("笔记已转为仅自己可见")
      );
    } finally {
      h.engine.dispose();
    }
  });
  it("默认退出不收回原团公开笔记，但本机副本自动转为仅自己可见；新建亲友团也不带入残留公开态", async () => {
    const shared = note({
      id: "shared",
      by: "me",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const h = harness([shared]);
    try {
      await h.engine.run("push", { force: true });
      const res = await h.engine.logout();
      expect(res).toEqual({ retracted: 0 });
      expect(rows.get("shared")!.visibility).toBe("team");
      expect((await teamApi.sync("other-test-member", 0)).entities).toHaveLength(
        1
      );
      expect(h.state().links[0].visibility).toBe("private");
    } finally {
      h.engine.dispose();
    }

    // 模拟本机残留旧 team 标记笔记与他人的笔记，直接建新团时须先私密化再同步
    rows = new Map();
    const stale = note({
      id: "stale-team",
      by: "me",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const stranger = note({
      id: "stranger",
      by: "other",
      visibility: "team",
      images: [],
      image: undefined,
      imageOffsets: undefined,
    });
    const h2 = harness([stale, stranger], { signedIn: false });
    try {
      await h2.engine.create({ teamName: "新亲友团", nickname: "测试" });
      expect(h2.state().links.map(l => [l.id, l.visibility])).toEqual([
        ["stale-team", "private"],
      ]);
      expect(rows.get("stale-team")!.visibility).toBe("private");
      expect(rows.has("stranger")).toBe(false);
      expect((await teamApi.sync("other-test-member", 0)).entities).toEqual([]);
    } finally {
      h2.engine.dispose();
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
    const withTeamNote = {
      ...empty(),
      links: [note({ id: "shared", by: "me", visibility: "team" }), note({ id: "other", by: "other", visibility: "team" })],
    };
    const left = prepareLeave(withTeamNote, null).links!;
    expect(left.map(l => [l.id, l.visibility])).toEqual([["shared", "private"]]);
    const joined = prepareJoin(withTeamNote).collections.links!;
    expect(joined.map(l => [l.id, l.visibility])).toEqual([
      ["shared", "private"],
    ]);
    const outgoing = planPush(c, acc(), MY, "editor").out[0];
    expect(
      refreshUploadedNote(outgoing, { ...c, links: [] }, new Map(), MY)
    ).toBeNull();
  });
});
