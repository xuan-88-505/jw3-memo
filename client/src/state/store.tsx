import { clampSize, type PanelSize } from "@/lib/panelSize";
import { flushSync } from "react-dom";
import { nanoid } from "nanoid";
import {
  canWriteRecordNote,
  privatizeOwnLinks,
  recordNoteChange,
  recordNoteVisibilityChange,
} from "@/lib/recordNotes";
export { canWriteRecordNote } from "@/lib/recordNotes";
import {
  installPanelHoldListener,
  isDataHold,
  notifyHoldBlocked,
  onHoldBlocked,
  registerStrictFlush,
} from "@/lib/update/hold";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ME_ID,
  SEED_CHARACTERS,
  SEED_MEMBERS,
  SEED_TEAM,
  XINFA_LIST,
  defaultTalents,
  layersOf,
  xinfasOf,
  rivalEdit,
  seedSchemes,
} from "@/data/seed";
import type { GearConfig } from "@/data/enchants";
import {
  applyConfig,
  CALC_SWITCH_LABEL,
  hasteOf,
  makeLoadout,
  patchDelta,
  seedLoadoutZixia,
  seedLoadoutZixiaAlt,
  applyDraft,
  draftChanges,
  type DpsPoint,
  type GearDraft,
  type Loadout,
  type LoadoutSource,
} from "@/data/gear";
import {
  seedBlacklist,
  seedRaidLogs,
  type BlackEntry,
  type RaidLog,
} from "@/data/records";
import {
  autoTitle,
  seedLinks,
  visibleLinks,
  type LinkVisibility,
  type NoteDraft,
  type SharedLink,
} from "@/data/links";
import { MODES } from "@/data/types";
import type { BuffSelection } from "@/lib/buffs";
import { diffVersions, hasGameChange } from "@/lib/diff";
import {
  activeSetFromMode,
  cleanActiveSet,
  compareSchemes,
  defaultSchemeTitle,
  newSchemeId,
  normalizeSynced,
} from "@/lib/schemeSets";
import { copyTalentFields } from "@/lib/talentSets";
import { pickAfterRemove } from "@/lib/loadoutPick";
import { DEFAULT_HOTKEYS, type Hotkey } from "@/lib/hotkey";
import type { NoteImage } from "@/lib/image";
import {
  DESKTOP_PLATFORM,
  IS_DESKTOP,
  WINDOW_LABEL,
  backupData,
  isSaveConflict,
  loadData,
  onDataChanged,
  onPanelShown,
  saveData,
} from "@/lib/desktop";
import { HUANGJI_MOODS, type HuangjiMood } from "@/components/brand/Huangji";
import type {
  Character,
  DataState,
  Macro,
  ManagerSection,
  Member,
  Mode,
  Platform,
  Role,
  Scene,
  Scheme,
  SchemeVersion,
  SyncStatus,
  Team,
  CharacterAvatar,
  TalentSet,
} from "@/data/types";
import { tx } from "@/lib/i18n";
import { isNewer, loadoutFromCalc, type CalcResult } from "@/lib/dpsCalc";
import {
  loadoutFromSeed,
  needsSeasonSync,
  seasonSync,
  type Seed,
} from "@/lib/calcEngine";
import { requestSync } from "@/lib/team/bus";
import { mergePersisted } from "@/lib/team/merge";

// ---------- 状态 ----------

/** 新建条目 ID 的随机后缀：亲友团里各人的 ID 不会撞，也猜不到 */
function randSuffix() {
  return Math.random().toString(36).slice(2, 8);
}

export type ToastSurface = "panel" | "manager";
export interface UiToastAction {
  label: string;
  onClick: () => void;
}
export interface UiToast {
  id: number;
  surface: ToastSurface;
  kind: "success" | "error" | "info";
  text: string;
  action?: UiToastAction;
}

export interface Draft {
  schemeId: string;
  xinfa: string;
  mode: Mode;
  /** 0 表示新建方案 */
  baseVersion: number;
  macros: Macro[];
  /** 第一套奇穴；其余几套在 moreTalents，规则同 SchemeVersion */
  talents: number[];
  talentsName?: string;
  moreTalents?: TalentSet[];
  /** 新建还没保存的方案，自定义标题先放在草稿里 */
  title?: string;
}

export interface PendingConflict {
  schemeId: string;
  rival: SchemeVersion;
  note: string;
  /** 我的改动是基于哪个版本（联网冲突时由服务器给出；原型里就是本地最新版） */
  base?: SchemeVersion;
}

export interface ProtoState {
  team: Team | null;
  members: Member[];
  characters: Character[];
  schemes: Scheme[];
  drafts: Record<string, Draft>;
  pendingConflict: PendingConflict | null;

  platform: Platform;
  scene: Scene;
  dataState: DataState;
  simulateConflict: boolean;

  panelOpen: boolean;
  pinned: boolean;
  panelOffset: { x: number; y: number };
  /** 用户调过的面板大小；null 表示默认 360 × 500 */
  panelSize: PanelSize | null;
  coachSeen: boolean;
  /** 设置：开机自动启动（原型只记状态） */
  launchAtLogin: boolean;
  /** 设置：托盘黄鸡的动效。hover = 悬停时动（默认），always = 一直动，off = 不动 */
  trayMotion: TrayMotion;
  managerOpen: boolean;
  managerSection: ManagerSection;
  managerIntent: ManagerIntent | null;
  activeCharId: string;
  /** 面板里每个角色、每个心法在看哪个方案（一个心法可以有好几套宏） */
  activeSet: Record<string, Record<string, string>>;
  /** 多心法角色在面板里正在看的心法 */
  activeXinfa: Record<string, string>;
  selectedSchemeId: string;
  changelogFilter: string;
  /** 方案库里显示哪一页：方案列表 + 编辑，或二级页「修改记录」 */
  schemesPage: "list" | "changelog";
  /**
   * 修改记录里关注的心法。null 表示用户还没改过，用默认值（见 followedXinfa）。
   * 只属于本人，存在本机，不同步给亲友。
   */
  followedXinfa: string[] | null;
  /**
   * 管理窗口侧栏的顺序（不含底部的「设置」）。null 表示用户没排过，用 DEFAULT_NAV。
   * 只属于本人，存在本机，不同步给亲友。
   */
  navOrder: NavSection[] | null;
  toasts: UiToast[];
  /**
   * 便签：每个角色一份（按角色 id 存），和心法、PVE/PVP 无关。
   * 只属于本人，不进亲友团共享的数据。
   */
  notes: Record<string, Note>;
  /**
   * 配装与木桩：按配装 id 存，和便签一样只属于本人。
   * 配装按心法建，关联角色是可选的（Loadout.charId）。
   */
  loadouts: Record<string, Loadout>;
  /** 配装页正在看的配装 */
  activeLoadoutId: string | null;
  /** 本机设置：每台电脑分开保存，不同步给亲友 */
  hotkeys: Record<Platform, Hotkey>;
  /** 记录：打本记录和避雷名单，亲友团共享 */
  raidLogs: RaidLog[];
  blacklist: BlackEntry[];
  /** 链接：亲友团可见的全团共享；仅自己可见的只有添加人看得到 */
  links: SharedLink[];
  /** 正在录制新快捷键时，暂停全局快捷键 */
  recordingHotkey: boolean;
}

function seedData() {
  return {
    team: { ...SEED_TEAM },
    members: SEED_MEMBERS.map(m => ({ ...m })),
    characters: SEED_CHARACTERS.map(c => ({ ...c, synced: { ...c.synced } })),
    schemes: seedSchemes(),
    drafts: {},
    pendingConflict: null,
    raidLogs: seedRaidLogs(),
    blacklist: seedBlacklist(),
    links: seedLinks(ME_ID),
  };
}

/** 新建配装要用的参数：新建弹窗填好后交给配装页去建（导入的要先算） */
export interface NewLoadoutInput {
  xinfa: string;
  name: string;
  charId: string | null;
  source: LoadoutSource;
  sourceId: string | null;
  /** 新建时改过的附魔和五彩石；不传就用导入的 */
  config?: GearConfig;
  /** 按截图识别出的当季输入（source 为 image）；建配装时直接用原版算 */
  scan?: Seed;
}

/**
 * 打开管理窗口或切页时顺便要做的事：添加角色、新建某心法某模式的方案，
 * 或在配装页按填好的参数新建配装（从「我的角色」进来）
 */
export type ManagerIntent =
  | "add-character"
  /** 面板通知里点了「更新」：设置页打开一键更新弹窗 */
  | "app-update"
  | { newScheme: { xinfa: string; mode: Mode } }
  | { newLoadout: NewLoadoutInput };

export interface Note {
  text: string;
  /** 最后编辑时间 */
  at: string;
}
export const NOTE_MAX = 2000;
/** 便签的本地记录；必须在 initialState 之前定义 */
const NOTES_KEY = "tongdiao.notes.v3";
/** 上一版：全局一份 */
const GLOBAL_NOTE_KEY = "tongdiao.note.v2";
/** 更早一版：也是每个角色一份 */
const OLD_NOTES_KEY = "tongdiao.notes.v1";
const SEED_NOTES: Record<string, Note> = {
  c1: {
    text: "周三、周日 20:00 打 25 人英雄，团长 YY 88123\n还缺：腰坠、暗器\n每周一记得领帮会资源",
    at: "2026-10-28T21:12:00+08:00",
  },
  c2: {
    text: "奶妈位，团长要求进本前报一下装分\n周五 21:00 帮会战",
    at: "2026-10-27T19:40:00+08:00",
  },
};
/** 去掉空便签 */
function cleanNotes(v: unknown): Record<string, Note> {
  if (!v || typeof v !== "object") return {};
  const out: Record<string, Note> = {};
  for (const [id, n] of Object.entries(v as Record<string, Note | null>))
    if (n && typeof n.text === "string" && n.text.trim()) out[id] = n;
  return out;
}
/** 旧的全局便签交给当时选中的角色，不复制给所有角色 */
function adoptGlobalNote(
  note: unknown,
  charId: string | undefined
): Record<string, Note> {
  const n = note as Note | null;
  if (!charId || !n || typeof n.text !== "string" || !n.text.trim()) return {};
  return { [charId]: n };
}
function readNotes(activeCharId: string): Record<string, Note> {
  if (typeof window === "undefined") return SEED_NOTES;
  try {
    const raw = localStorage.getItem(NOTES_KEY);
    if (raw !== null) return cleanNotes(JSON.parse(raw));
    const global = localStorage.getItem(GLOBAL_NOTE_KEY);
    if (global !== null)
      return adoptGlobalNote(JSON.parse(global), activeCharId);
    const old = localStorage.getItem(OLD_NOTES_KEY);
    if (old !== null) return cleanNotes(JSON.parse(old));
    return SEED_NOTES;
  } catch {
    return SEED_NOTES;
  }
}
/** 侧栏默认顺序；「设置」固定在底部，不参与排序 */
export type NavSection = Exclude<ManagerSection, "settings">;
export const DEFAULT_NAV: NavSection[] = [
  "schemes",
  "characters",
  "gear",
  "records",
  "team",
];
/** 去掉未知项和重复项，补上新增的项，保证每一项都在且只出现一次 */
function normalizeNav(list: unknown): NavSection[] | null {
  if (!Array.isArray(list)) return null;
  const known = list.filter(
    (k, i): k is NavSection =>
      DEFAULT_NAV.includes(k as NavSection) && list.indexOf(k) === i
  );
  return [...known, ...DEFAULT_NAV.filter(k => !known.includes(k))];
}
/** 侧栏顺序的本地记录；必须在 initialState 之前定义 */
const NAV_KEY = "tongdiao.navOrder.v1";
function readNavOrder(): NavSection[] | null {
  try {
    const raw =
      typeof window !== "undefined" ? localStorage.getItem(NAV_KEY) : null;
    return raw ? normalizeNav(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
/** 关注心法的本地记录；必须在 initialState 之前定义 */
const FOLLOW_KEY = "tongdiao.followedXinfa.v1";
function readFollowed(): string[] | null {
  try {
    const raw =
      typeof window !== "undefined" ? localStorage.getItem(FOLLOW_KEY) : null;
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? v.filter(x => typeof x === "string") : null;
  } catch {
    return null;
  }
}
/** 托盘提示"看过"的本地记录；必须在 initialState 之前定义 */
/** 面板调过的大小；不分系统 */
const PANEL_SIZE_KEY = "tongdiao.panelSize.v1";
function readPanelSize(): PanelSize | null {
  try {
    const raw =
      typeof window !== "undefined"
        ? localStorage.getItem(PANEL_SIZE_KEY)
        : null;
    const v = raw ? JSON.parse(raw) : null;
    if (v && Number.isFinite(v.w) && Number.isFinite(v.h)) return clampSize(v);
  } catch {
    /* 读不到就用默认大小 */
  }
  return null;
}
/** 面板拖到的位置（相对托盘旁默认位置的偏移）；记下系统，换系统时不沿用 */
const PANEL_POS_KEY = "tongdiao.panelOffset.v1";
function readPanelOffset(platform: Platform): { x: number; y: number } {
  try {
    const raw =
      typeof window !== "undefined"
        ? localStorage.getItem(PANEL_POS_KEY)
        : null;
    const v = raw ? JSON.parse(raw) : null;
    if (
      v &&
      v.platform === platform &&
      Number.isFinite(v.x) &&
      Number.isFinite(v.y)
    )
      return { x: v.x, y: v.y };
  } catch {
    /* 读不到就用默认位置 */
  }
  return { x: 0, y: 0 };
}
const COACH_KEY = "tongdiao.coachSeen";

function readCoachSeen() {
  try {
    return (
      typeof window !== "undefined" && localStorage.getItem(COACH_KEY) === "1"
    );
  } catch {
    return false;
  }
}

/** 网页原型没有 data.json；记录笔记单独持久化，桌面仍只认 data.json。 */
const RECORD_NOTES_KEY = "tongdiao.recordNotes.v1";
function readRecordLinks(): SharedLink[] {
  if (!IS_DESKTOP && typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(RECORD_NOTES_KEY);
      if (raw !== null) {
        const links: unknown = JSON.parse(raw);
        if (
          Array.isArray(links) &&
          links.every(
            l =>
              l &&
              typeof l.id === "string" &&
              typeof l.by === "string" &&
              typeof l.title === "string" &&
              typeof l.url === "string" &&
              (l.visibility === "team" || l.visibility === "private")
          )
        )
          return links;
      }
    } catch {
      // 损坏或被禁用时不覆盖桌面数据，网页退回示例。
    }
  }
  return seedLinks(ME_ID);
}

const initialState: ProtoState = {
  ...seedData(),
  links: readRecordLinks(),
  notes: readNotes("c1"),
  loadouts: { lo1: seedLoadoutZixia(), lo2: seedLoadoutZixiaAlt() },
  activeLoadoutId: "lo1",
  platform: "win",
  scene: "desktop",
  dataState: "normal",
  simulateConflict: false,
  panelOpen: false,
  pinned: false,
  panelOffset: readPanelOffset("win"),
  panelSize: readPanelSize(),
  coachSeen: readCoachSeen(),
  launchAtLogin: true,
  trayMotion: "hover",
  managerOpen: false,
  managerSection: "schemes",
  managerIntent: null,
  activeCharId: "c1",
  activeSet: {},
  activeXinfa: {},
  selectedSchemeId: "紫霞功-PVE",
  changelogFilter: "全部",
  schemesPage: "list",
  followedXinfa: readFollowed(),
  navOrder: readNavOrder(),
  toasts: [],
  hotkeys: { ...DEFAULT_HOTKEYS },
  recordingHotkey: false,
};

// ---------- 桌面版数据 ----------

/**
 * 桌面版第一次打开：不带示例数据，自己是唯一成员，没有亲友团。
 * 读到 data.json 后再用文件里的内容覆盖。
 */
function desktopInitial(): Partial<ProtoState> {
  const self = SEED_MEMBERS.find(m => m.id === ME_ID) ?? SEED_MEMBERS[0];
  return {
    team: null,
    members: [{ ...self, role: "admin", joinedAt: new Date().toISOString() }],
    characters: [],
    schemes: [],
    drafts: {},
    pendingConflict: null,
    raidLogs: [],
    blacklist: [],
    links: [],
    loadouts: {},
    activeLoadoutId: null,
    notes: {},
    platform: DESKTOP_PLATFORM,
    scene: "desktop",
    dataState: "normal",
    panelOffset: { x: 0, y: 0 },
    panelSize: null,
    coachSeen: true,
    launchAtLogin: false,
    managerOpen: true,
    managerSection: "characters",
    activeCharId: "",
    selectedSchemeId: "",
    followedXinfa: null,
    navOrder: null,
  };
}

/** 存进 data.json 的字段：业务数据和本机设置。面板开关、草稿、提示这类界面状态不存 */
const PERSIST_KEYS = [
  "team",
  "members",
  "characters",
  "schemes",
  "raidLogs",
  "blacklist",
  "links",
  "loadouts",
  "activeLoadoutId",
  "notes",
  "hotkeys",
  "launchAtLogin",
  "trayMotion",
  "followedXinfa",
  "navOrder",
  "activeCharId",
  "activeSet",
  "activeXinfa",
  "selectedSchemeId",
] as const satisfies readonly (keyof ProtoState)[];

/** 这些字段必须是数组，否则整份文件不认 */
const ARRAY_KEYS = new Set<string>([
  "members",
  "characters",
  "schemes",
  "raidLogs",
  "blacklist",
  "links",
]);

/** 两个窗口合并文件时，这些对象字段按里面的键逐个合并（配装、便签按条目） */
const MERGE_RECORD_KEYS: ReadonlySet<string> = new Set([
  "loadouts",
  "notes",
  "hotkeys",
]);

const DATA_APP = "tongdiao";
const DATA_VERSION = 1;

/** 生成 data.json 的内容；导出数据也用它 */
export function serializeData(s: ProtoState) {
  const data = Object.fromEntries(PERSIST_KEYS.map(k => [k, s[k]]));
  return JSON.stringify({ app: DATA_APP, version: DATA_VERSION, data });
}

/** 解析 data.json 或导入的文件；不是备忘录的数据时返回 null */
export function parseData(raw: string): Partial<ProtoState> | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const file = v as { app?: unknown; data?: unknown } | null;
  if (!file || file.app !== DATA_APP) return null;
  const data = file.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  for (const k of ARRAY_KEYS)
    if (k in data && !Array.isArray(data[k])) return null;
  const out: Record<string, unknown> = {};
  for (const k of PERSIST_KEYS) if (k in data) out[k] = data[k];
  const result = out as Partial<ProtoState>;
  if ("notes" in out) result.notes = cleanNotes(out.notes);
  else if ("note" in data) {
    const chars = Array.isArray(data.characters)
      ? (data.characters as Character[])
      : [];
    const active =
      typeof data.activeCharId === "string" &&
      chars.some(c => c.id === data.activeCharId)
        ? data.activeCharId
        : chars.find(c => c.ownerId === ME_ID)?.id;
    result.notes = adoptGlobalNote(data.note, active);
  }
  if ("navOrder" in out) result.navOrder = normalizeNav(out.navOrder);
  // 旧数据：角色的同步记录按「心法 → 模式」存，面板按角色记 PVE / PVP。都转成按方案 id
  if (Array.isArray(out.characters))
    result.characters = (out.characters as Character[]).map(c =>
      c && typeof c === "object"
        ? { ...c, synced: normalizeSynced(c.synced) }
        : c
    );
  if ("activeSet" in out) result.activeSet = cleanActiveSet(out.activeSet);
  else if ("activeMode" in data && result.characters) {
    const chars = result.characters;
    const ids = new Set(
      Array.isArray(out.schemes)
        ? (out.schemes as Scheme[]).map(s => s?.id)
        : []
    );
    result.activeSet = activeSetFromMode(
      data.activeMode,
      chars,
      id => {
        const c = chars.find(x => x.id === id);
        return c ? xinfasOf(c) : [];
      },
      ids
    );
  }
  if ("team" in out) {
    const t = out.team as Partial<Team> | null;
    result.team =
      t && typeof t === "object" && typeof t.name === "string"
        ? {
            name: t.name,
            inviteCode: typeof t.inviteCode === "string" ? t.inviteCode : "",
          }
        : null;
  }
  if ("hotkeys" in out)
    result.hotkeys = {
      ...DEFAULT_HOTKEYS,
      ...(out.hotkeys as Partial<Record<Platform, Hotkey>>),
    };
  return result;
}

// ---------- 派生数据 ----------

export type TrayMotion = "hover" | "always" | "off";

export function latest(scheme: Scheme | undefined): SchemeVersion | undefined {
  return scheme?.versions[scheme.versions.length - 1];
}

export function schemeById(
  state: ProtoState,
  id: string | null | undefined
): Scheme | undefined {
  return id ? state.schemes.find(s => s.id === id) : undefined;
}

/** 这个心法下已经保存过的方案（一套一套的宏），先建的在前 */
export function setsOf(state: ProtoState, xinfa: string): Scheme[] {
  return state.schemes
    .filter(s => s.xinfa === xinfa && s.versions.length > 0)
    .sort(compareSchemes);
}

/** 方案库左栏一个心法下的方案：已保存的按顺序，正在新建、还没保存的排在后面 */
export function listedSetIds(state: ProtoState, xinfa: string): string[] {
  const saved = setsOf(state, xinfa).map(s => s.id);
  const fresh = Object.values(state.drafts)
    .filter(d => d.xinfa === xinfa && !saved.includes(d.schemeId))
    .map(d => d.schemeId)
    .sort();
  return [...saved, ...fresh];
}

/**
 * 方案库里实际显示的方案：选中的方案存在（或正在新建）就用它；
 * 否则用列表里的第一个，避免停在一个不存在的方案上。没有任何方案时返回 null。
 */
export function activeSchemeId(s: ProtoState): string | null {
  const id = s.selectedSchemeId;
  if (id && (!!latest(schemeById(s, id)) || !!s.drafts[id])) return id;
  for (const x of XINFA_LIST) {
    const first = listedSetIds(s, x)[0];
    if (first) return first;
  }
  return null;
}

/**
 * 角色在这个心法下现在用的方案：面板里切过就用切过的；
 * 否则用同步过的第一个方案，再否则用这个心法的第一个方案。没有方案时为空
 */
export function currentSetId(
  state: ProtoState,
  char: Character,
  xinfa: string
): string | undefined {
  const sets = setsOf(state, xinfa);
  const picked = state.activeSet[char.id]?.[xinfa];
  if (picked && sets.some(s => s.id === picked)) return picked;
  return (sets.find(s => s.id in char.synced) ?? sets[0])?.id;
}

/**
 * 角色在这个心法下要跟进更新的方案：同步过的方案 + 现在用的方案。
 * 一个心法有好几套宏时，没用过的那几套不算待同步，不会一下子冒出一堆通知
 */
export function trackedSets(
  state: ProtoState,
  char: Character,
  xinfa: string
): Scheme[] {
  const current = currentSetId(state, char, xinfa);
  return setsOf(state, xinfa).filter(
    s => s.id in char.synced || s.id === current
  );
}

/**
 * 配装用哪套奇穴：角色现在用的方案是 PVE 就用它；
 * 否则用这个心法第一个 PVE 方案，没有 PVE 方案时用第一个方案
 */
export function gearScheme(
  state: ProtoState,
  xinfa: string,
  char?: Character
): Scheme | undefined {
  const sets = setsOf(state, xinfa);
  const cur = char && schemeById(state, currentSetId(state, char, xinfa));
  if (cur && cur.mode === "PVE") return cur;
  return sets.find(s => s.mode === "PVE") ?? sets[0];
}

export function statusOf(
  state: ProtoState,
  char: Character,
  schemeId: string | undefined
): SyncStatus {
  const last = latest(schemeById(state, schemeId));
  if (!last) return "none";
  const synced = char.synced[schemeId!];
  if (synced === undefined) return "never";
  return synced >= last.version ? "synced" : "pending";
}
/**
 * 面板里正在看的心法：用户切过就用切过的；
 * 否则先看有待同步的，再看有方案的，最后是第一个
 */
export function viewXinfa(state: ProtoState, char: Character): string {
  const xs = xinfasOf(char);
  const picked = state.activeXinfa[char.id];
  if (picked && xs.includes(picked)) return picked;
  return (
    xs.find(x =>
      trackedSets(state, char, x).some(s =>
        isPending(statusOf(state, char, s.id))
      )
    ) ??
    xs.find(x => setsOf(state, x).length > 0) ??
    xs[0]
  );
}

export function isPending(s: SyncStatus) {
  return s === "pending" || s === "never";
}

/** 关注的心法；用户没改过时，默认是有方案的心法 + 自己角色的心法 */
export function navOrder(state: ProtoState): NavSection[] {
  return state.navOrder ?? DEFAULT_NAV;
}
export function isDefaultNav(state: ProtoState): boolean {
  return navOrder(state).every((k, i) => k === DEFAULT_NAV[i]);
}
export function followedXinfa(state: ProtoState): string[] {
  if (state.followedXinfa) return state.followedXinfa;
  const mine = myCharacters(state).flatMap(xinfasOf);
  return XINFA_LIST.filter(
    x => mine.includes(x) || state.schemes.some(s => s.xinfa === x)
  );
}

export function myCharacters(state: ProtoState) {
  return state.characters.filter(c => c.ownerId === ME_ID);
}

export function charPending(state: ProtoState, char: Character) {
  return xinfasOf(char).some(x =>
    trackedSets(state, char, x).some(s =>
      isPending(statusOf(state, char, s.id))
    )
  );
}

export function pendingCount(state: ProtoState) {
  return myCharacters(state).filter(c => charPending(state, c)).length;
}

/** 通知：我的角色里每个待同步的方案算一条 */
export interface InboxItem {
  key: string;
  char: Character;
  xinfa: string;
  /** 方案的模式标签（PVE / PVP） */
  mode: Mode;
  scheme: Scheme;
  last: SchemeVersion;
  /** 上次同步的版本；没同步过时为空 */
  base?: SchemeVersion;
  /** 上次同步之后的所有版本，按版本号升序 */
  versions: SchemeVersion[];
}

export function inboxItems(state: ProtoState): InboxItem[] {
  const items: InboxItem[] = [];
  for (const char of myCharacters(state)) {
    for (const xinfa of xinfasOf(char)) {
      for (const scheme of trackedSets(state, char, xinfa)) {
        if (!isPending(statusOf(state, char, scheme.id))) continue;
        const last = latest(scheme)!;
        const synced = char.synced[scheme.id];
        items.push({
          key: `${char.id}-${scheme.id}`,
          char,
          xinfa,
          mode: scheme.mode,
          scheme,
          last,
          base:
            synced === undefined
              ? undefined
              : scheme.versions.find(v => v.version === synced),
          versions: scheme.versions.filter(v => v.version > (synced ?? 0)),
        });
      }
    }
  }
  return items.sort((a, b) => b.last.at.localeCompare(a.last.at));
}

export function me(state: ProtoState): Member | undefined {
  return state.members.find(m => m.id === ME_ID);
}

export function memberName(state: ProtoState, id: string) {
  return state.members.find(m => m.id === id)?.name ?? tx("已离开的成员");
}

export function canEdit(state: ProtoState) {
  const role = me(state)?.role;
  return role === "admin" || role === "editor";
}

export function isOnline(state: ProtoState) {
  // 首次使用（还没加入亲友团）也是在线状态，能正常保存
  return state.dataState === "normal" || state.dataState === "onboarding";
}

/** 只有自己在用：没加入亲友团，或亲友团里只有自己。此时不显示作者名，只显示时间 */
export function isSolo(state: ProtoState) {
  return !state.team || state.members.length <= 1;
}

// ---------- 操作 ----------

type Action =
  | { type: "patch"; patch: Partial<ProtoState> }
  | { type: "update"; fn: (s: ProtoState) => Partial<ProtoState> };

function reducer(state: ProtoState, action: Action): ProtoState {
  switch (action.type) {
    case "patch":
      return { ...state, ...action.patch };
    case "update":
      return { ...state, ...action.fn(state) };
  }
}

function newInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = (n: number) =>
    Array.from(
      { length: n },
      () => chars[Math.floor(Math.random() * chars.length)]
    ).join("");
  return `TD-${pick(4)}-${pick(4)}`;
}

/** 解除角色和配装的关联。keepXinfa：只保留这个心法的关联 */
function unlinkLoadouts(
  loadouts: Record<string, Loadout>,
  charId: string,
  keepXinfa: string[] = []
): Record<string, Loadout> {
  let changed = false;
  const out: Record<string, Loadout> = {};
  for (const [k, lo] of Object.entries(loadouts)) {
    if (lo.charId === charId && !keepXinfa.includes(lo.xinfa)) {
      out[k] = { ...lo, charId: null };
      changed = true;
    } else out[k] = lo;
  }
  return changed ? out : loadouts;
}

/** 配装列表：同一心法的放在一起，按第一次出现的顺序 */
export function loadoutList(state: ProtoState): Loadout[] {
  const all = Object.values(state.loadouts);
  const order: string[] = [];
  for (const lo of all) if (!order.includes(lo.xinfa)) order.push(lo.xinfa);
  return order.flatMap(x => all.filter(lo => lo.xinfa === x));
}

/**
 * 配装最近一次由本人变动的时间：导入、换装备、改附魔、测木桩。
 * 技改后自动重算的记录（kind 为 patch）不算，不然技改一来所有配装都一样新。
 */
function loadoutTouchedAt(lo: Loadout): number {
  let at = new Date(lo.importedAt).getTime();
  for (const p of lo.history) {
    if (p.kind === "patch") continue;
    at = Math.max(at, new Date(p.at).getTime());
  }
  return at;
}

/**
 * 角色的当前配装：关联到这个角色的配装里，最近改过或导入的一套。
 * 没有关联任何配装时返回 null。
 */
export function currentLoadout(
  state: ProtoState,
  charId: string
): Loadout | null {
  let best: Loadout | null = null;
  for (const lo of Object.values(state.loadouts)) {
    if (lo.charId !== charId) continue;
    if (!best || loadoutTouchedAt(lo) > loadoutTouchedAt(best)) best = lo;
  }
  return best;
}

/**
 * 关联到这个角色的全部配装，最近改过或导入的在前。
 * 排序稳定，时间相同时保持原顺序，所以第一套就是 currentLoadout。
 */
export function charLoadouts(state: ProtoState, charId: string): Loadout[] {
  return Object.values(state.loadouts)
    .filter(lo => lo.charId === charId)
    .sort((a, b) => loadoutTouchedAt(b) - loadoutTouchedAt(a));
}

/** 技改后重算（原型：按版本号给一个稳定的小幅变化） */
function recalcAfterPatch(
  st: ProtoState,
  xinfa: string,
  version: number,
  at: string
): Record<string, Loadout> {
  const out = { ...st.loadouts };
  for (const lo of Object.values(out)) {
    if (lo.xinfa !== xinfa) continue;
    const dps = Math.round(lo.dps * (1 + patchDelta(xinfa, version) / 100));
    out[lo.id] = {
      ...lo,
      dps,
      history: [
        ...lo.history,
        {
          at,
          dps,
          label: tx("v{0} 技改", version),
          kind: "patch",
          detail: tx("奇穴有变化"),
        },
      ],
    };
  }
  return out;
}

function appendVersion(
  schemes: Scheme[],
  schemeId: string,
  version: SchemeVersion,
  base?: Draft
) {
  const exists = schemes.some(s => s.id === schemeId);
  if (!exists && base) {
    return [
      ...schemes,
      {
        id: schemeId,
        xinfa: base.xinfa,
        mode: base.mode,
        ...(base.title ? { title: base.title } : {}),
        versions: [version],
      },
    ];
  }
  return schemes.map(s =>
    // 已经有这个版本号（联网冲突时服务器的版本已经写进来了）就不再加
    s.id === schemeId && !s.versions.some(v => v.version === version.version)
      ? { ...s, versions: [...s.versions, version] }
      : s
  );
}

/** 从方案的最新版本生成草稿；方案不存在或没有版本时为空 */
function draftOf(scheme: Scheme | undefined): Draft | undefined {
  const last = latest(scheme);
  if (!scheme || !last) return undefined;
  return {
    schemeId: scheme.id,
    xinfa: scheme.xinfa,
    mode: scheme.mode,
    baseVersion: last.version,
    macros: last.macros.map(m => ({ ...m })),
    ...copyTalentFields(last),
  };
}

/** 同心法已有的方案和还没保存的新方案：起默认名字时避开重名 */
function siblingsOf(s: ProtoState, xinfa: string) {
  return [
    ...s.schemes.filter(x => x.xinfa === xinfa),
    ...Object.values(s.drafts).filter(
      d => d.xinfa === xinfa && !s.schemes.some(x => x.id === d.schemeId)
    ),
  ];
}

let toastSeq = 1;

type NoteChange = (s: ProtoState) => { id: string; links: SharedLink[] } | null;
type CommitNote = (change: NoteChange) => Promise<string | null>;

function useActions(
  dispatch: React.Dispatch<Action>,
  stateRef: React.MutableRefObject<ProtoState>,
  noteCommit: React.MutableRefObject<CommitNote>
) {
  const patch = useCallback(
    (p: Partial<ProtoState>) => dispatch({ type: "patch", patch: p }),
    [dispatch]
  );
  const update = useCallback(
    (fn: (s: ProtoState) => Partial<ProtoState>) =>
      dispatch({ type: "update", fn }),
    [dispatch]
  );

  return useMemo(() => {
    const toast = (
      surface: ToastSurface,
      kind: UiToast["kind"],
      text: string,
      action?: UiToastAction
    ) => {
      const id = toastSeq++;
      update(s => ({
        toasts: [
          ...s.toasts.filter(t => t.surface !== surface),
          { id, surface, kind, text, ...(action ? { action } : {}) },
        ],
      }));
      window.setTimeout(
        () => update(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
        action ? 4200 : 2600
      );
    };

    const setRecordNoteVisibility = async (
      id: string,
      visibility: LinkVisibility,
      opts?: { undoable?: boolean }
    ) => {
      let prevVis: LinkVisibility | null = null;
      const savedId = await noteCommit.current(s => {
        const res = recordNoteVisibilityChange(s, id, visibility);
        if (res) {
          prevVis = s.links.find(l => l.id === id)?.visibility ?? null;
        }
        return res;
      });
      if (savedId) {
        const revertTo = prevVis;
        const undo: UiToastAction | undefined =
          opts?.undoable !== false && revertTo && revertTo !== visibility
            ? {
                label: tx("撤销"),
                onClick: () => {
                  void setRecordNoteVisibility(id, revertTo, {
                    undoable: false,
                  });
                },
              }
            : undefined;
        toast(
          "manager",
          "success",
          visibility === "team"
            ? tx("已设为亲友团可见")
            : tx("已设为仅自己可见"),
          undo
        );
        return true;
      }
      if (!isDataHold())
        toast("manager", "error", tx("未能修改可见范围，请重试"));
      return false;
    };

    /** 把草稿存成新版本。管理窗口保存草稿、面板里直接新建都走这里 */
    const commitDraft = (draft: Draft, note: string) => {
      const schemeId = draft.schemeId;
      const last = latest(
        stateRef.current.schemes.find(x => x.id === schemeId)
      );
      const version: SchemeVersion = {
        version: (last?.version ?? 0) + 1,
        macros: draft.macros,
        ...copyTalentFields(draft),
        note,
        authorId: ME_ID,
        at: new Date().toISOString(),
      };
      // 只改了备注或奇穴套的名字：游戏里不用动，已同步的角色继续算已同步
      const noGameChange =
        !!last &&
        !hasGameChange(diffVersions(last, version, layersOf(draft.xinfa)));
      // 配装用的那个 PVE 方案奇穴变了：用这个心法、已导入配装的我的角色重算一次。
      // 配装计算只用第一套奇穴，其余几套变了不用重算
      const talentChanged =
        !last || last.talents.some((t, i) => t !== draft.talents[i]);
      update(st => {
        const drafts = { ...st.drafts };
        delete drafts[schemeId];
        const schemes = appendVersion(st.schemes, schemeId, version, draft);
        const after = { ...st, schemes };
        const feedsGear =
          draft.mode === "PVE" &&
          talentChanged &&
          (gearScheme(after, draft.xinfa)?.id === schemeId ||
            myCharacters(after).some(
              c => gearScheme(after, draft.xinfa, c)?.id === schemeId
            ));
        return {
          schemes,
          drafts,
          loadouts: feedsGear
            ? recalcAfterPatch(st, draft.xinfa, version.version, version.at)
            : st.loadouts,
          characters: noGameChange
            ? st.characters.map(c =>
                c.synced[schemeId] === last!.version
                  ? {
                      ...c,
                      synced: { ...c.synced, [schemeId]: version.version },
                    }
                  : c
              )
            : st.characters,
        };
      });
    };
    return {
      toast,
      dismissToast: (id: number) =>
        update(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),

      // 演示台控制
      setPlatform: (platform: Platform) =>
        update(s => ({
          platform,
          scene: platform === "mac" ? "desktop" : s.scene,
          // Windows 从右下角算、Mac 从右上角算，换系统时回到托盘旁
          panelOffset: platform === s.platform ? s.panelOffset : { x: 0, y: 0 },
        })),
      setScene: (scene: Scene) => patch({ scene }),
      setSimulateConflict: (on: boolean) => patch({ simulateConflict: on }),
      setHotkey: (platform: Platform, hk: Hotkey) =>
        update(s => ({ hotkeys: { ...s.hotkeys, [platform]: hk } })),
      resetHotkey: (platform: Platform) =>
        update(s => ({
          hotkeys: { ...s.hotkeys, [platform]: DEFAULT_HOTKEYS[platform] },
        })),
      setRecordingHotkey: (recordingHotkey: boolean) =>
        patch({ recordingHotkey }),
      setMyRole: (role: Role) =>
        update(s => ({
          members: s.members.map(m => (m.id === ME_ID ? { ...m, role } : m)),
        })),
      setDataState: (dataState: DataState) =>
        update(s => {
          if (dataState === "onboarding") {
            // 模拟新用户：还没加入亲友团，但自己能正常用全部功能
            const self = s.members.find(m => m.id === ME_ID) ?? SEED_MEMBERS[0];
            return {
              dataState,
              // 托盘提示重新出现
              coachSeen: false,
              team: null,
              members: [
                { ...self, role: "admin", joinedAt: new Date().toISOString() },
              ],
              characters: [],
              schemes: [],
              drafts: {},
              pendingConflict: null,
              raidLogs: [],
              blacklist: [],
              links: [],
              loadouts: {},
              activeLoadoutId: null,
              selectedSchemeId: "",
              managerSection: "characters",
            };
          }
          // 从首次使用切回「正常」：恢复示例数据
          if (s.dataState === "onboarding" && dataState === "normal" && !s.team)
            return { dataState, ...seedData(), activeCharId: "c1" };
          return { dataState };
        }),
      retry: () => {
        // 桌面版在亲友团里：请管理窗口马上同步一次，结果由同步层更新
        if (IS_DESKTOP && stateRef.current.team) {
          requestSync();
          return;
        }
        patch({ dataState: "loading" });
        window.setTimeout(() => patch({ dataState: "normal" }), 900);
      },
      /** 桌面版导入数据：覆盖本机数据，丢掉没保存的草稿。亲友团状态不跟着文件变 */
      importData: (data: Partial<ProtoState>) => {
        const rest = { ...data };
        delete rest.team;
        if (Array.isArray(rest.links))
          rest.links = privatizeOwnLinks(rest.links);
        patch({
          ...rest,
          drafts: {},
          pendingConflict: null,
          managerIntent: null,
          schemesPage: "list",
        });
      },
      /** 亲友团同步层用：按最新状态改数据，不清草稿 */
      applyTeam: (fn: (s: ProtoState) => Partial<ProtoState>) => update(fn),

      // 面板
      dismissCoach: () => patch({ coachSeen: true }),
      setLaunchAtLogin: (launchAtLogin: boolean) => patch({ launchAtLogin }),
      setTrayMotion: (trayMotion: TrayMotion) => patch({ trayMotion }),
      togglePanel: () =>
        update(s => ({ panelOpen: !s.panelOpen, coachSeen: true })),
      setPanelOpen: (open: boolean) =>
        update(s => ({ panelOpen: open, coachSeen: s.coachSeen || open })),
      togglePin: () =>
        // 置顶只管"点外面不收起"，不动面板位置
        update(s => ({ pinned: !s.pinned })),
      setPanelOffset: (panelOffset: { x: number; y: number }) =>
        patch({ panelOffset }),
      resetPanelOffset: () => patch({ panelOffset: { x: 0, y: 0 } }),
      setPanelSize: (panelSize: PanelSize | null) => patch({ panelSize }),
      /** 设置里的「恢复默认」：位置和大小都回到默认 */
      resetPanelLayout: () =>
        patch({ panelOffset: { x: 0, y: 0 }, panelSize: null }),
      selectCharacter: (activeCharId: string) => patch({ activeCharId }),
      /** 面板里切换这个角色在这个心法下用哪套宏 */
      setActiveSet: (charId: string, xinfa: string, schemeId: string) =>
        update(s => ({
          activeSet: {
            ...s.activeSet,
            [charId]: { ...s.activeSet[charId], [xinfa]: schemeId },
          },
        })),
      setXinfa: (charId: string, xinfa: string) =>
        update(s => ({ activeXinfa: { ...s.activeXinfa, [charId]: xinfa } })),
      markSynced: (charId: string, schemeId: string) => {
        const s = stateRef.current;
        const char = s.characters.find(c => c.id === charId);
        const last = char && latest(schemeById(s, schemeId));
        if (!char || !last) return;
        update(st => ({
          characters: st.characters.map(c =>
            c.id === charId
              ? { ...c, synced: { ...c.synced, [schemeId]: last.version } }
              : c
          ),
        }));
        return { name: char.name, version: last.version };
      },
      markAllSynced: () => {
        const items = inboxItems(stateRef.current);
        if (!items.length) return 0;
        update(st => ({
          characters: st.characters.map(c => {
            const mine = items.filter(i => i.char.id === c.id);
            if (!mine.length) return c;
            const synced = { ...c.synced };
            for (const i of mine) synced[i.scheme.id] = i.last.version;
            return { ...c, synced };
          }),
        }));
        return items.length;
      },

      // 管理窗口
      openManager: (
        section?: ManagerSection,
        schemeId?: string,
        intent?: ManagerIntent
      ) =>
        update(s => ({
          managerOpen: true,
          managerIntent: intent ?? null,
          panelOpen: s.pinned ? s.panelOpen : false,
          managerSection: section ?? s.managerSection,
          selectedSchemeId: schemeId ?? s.selectedSchemeId,
        })),
      closeManager: () => patch({ managerOpen: false }),
      clearIntent: () => patch({ managerIntent: null }),
      /** 管理窗口里切到某一页，并带上到那页要做的事 */
      goTo: (managerSection: ManagerSection, intent?: ManagerIntent) =>
        patch({
          managerSection,
          schemesPage: "list",
          managerIntent: intent ?? null,
        }),
      setSection: (managerSection: ManagerSection) =>
        patch({ managerSection, schemesPage: "list" }),
      /** 打开方案库的二级页「修改记录」；传心法时只看这个心法 */
      openChangelog: (xinfa?: string) =>
        patch({
          managerSection: "schemes",
          schemesPage: "changelog",
          changelogFilter: xinfa ?? "全部",
        }),
      closeChangelog: () => patch({ schemesPage: "list" }),
      selectScheme: (selectedSchemeId: string) => patch({ selectedSchemeId }),
      setChangelogFilter: (changelogFilter: string) =>
        patch({ changelogFilter }),
      followXinfa: (xinfa: string) => {
        const list = followedXinfa(stateRef.current);
        if (list.includes(xinfa)) return;
        // 按门派顺序排，和添加弹窗里的顺序一致
        const next = XINFA_LIST.filter(x => x === xinfa || list.includes(x));
        patch({ followedXinfa: next });
      },
      setNavOrder: (order: ManagerSection[]) => {
        const next = normalizeNav(order);
        if (!next) return;
        // 排回默认顺序时清掉记录，以后默认顺序变了也能跟着变
        patch({
          navOrder: next.every((k, i) => k === DEFAULT_NAV[i]) ? null : next,
        });
      },
      resetNavOrder: () => patch({ navOrder: null }),
      unfollowXinfa: (xinfa: string) => {
        const s = stateRef.current;
        patch({
          followedXinfa: followedXinfa(s).filter(x => x !== xinfa),
          changelogFilter:
            s.changelogFilter === xinfa ? "全部" : s.changelogFilter,
        });
      },

      // 方案编辑
      /**
       * 新建一个方案（一套宏）：先是草稿，保存后才进方案库。返回新方案的 id。
       * 奇穴从 talentsFrom 那个方案复制（同心法的几套宏奇穴通常一样），没有就空着；宏是空的。
       * 没写名字、同心法同模式又已经有方案时，自动起一个带编号的名字
       */
      startNewScheme: (p: {
        xinfa: string;
        mode: Mode;
        title?: string;
        talentsFrom?: string;
      }): string => {
        const id = newSchemeId(p.xinfa);
        update(s => {
          const from =
            (p.talentsFrom && s.drafts[p.talentsFrom]) ||
            latest(schemeById(s, p.talentsFrom));
          const title =
            p.title?.trim() ||
            defaultSchemeTitle(siblingsOf(s, p.xinfa), p.xinfa, p.mode);
          const draft: Draft = {
            schemeId: id,
            xinfa: p.xinfa,
            mode: p.mode,
            ...(title ? { title } : {}),
            baseVersion: 0,
            macros: [],
            ...(from ? copyTalentFields(from) : { talents: defaultTalents() }),
          };
          return { drafts: { ...s.drafts, [id]: draft }, selectedSchemeId: id };
        });
        return id;
      },
      /** 没有草稿时，先从最新版本创建草稿再修改。方案不存在时不做任何事 */
      editDraft: (schemeId: string, fn: (d: Draft) => Draft) =>
        update(s => {
          const draft = s.drafts[schemeId] ?? draftOf(schemeById(s, schemeId));
          if (!draft) return {};
          return { drafts: { ...s.drafts, [schemeId]: fn(draft) } };
        }),
      /**
       * 把一段宏移到同心法的另一个方案，toId 为空时移到一个新方案。
       * 两边都改成草稿，各自保存后才生效（和手动删掉、再加上一样）。返回目标方案的 id
       */
      moveMacro: (
        fromId: string,
        macroId: string,
        toId: string | null
      ): string | null => {
        const s = stateRef.current;
        const from = s.drafts[fromId] ?? draftOf(schemeById(s, fromId));
        const macro = from?.macros.find(m => m.id === macroId);
        if (!from || !macro) return null;
        const targetId = toId ?? newSchemeId(from.xinfa);
        update(st => {
          const src = st.drafts[fromId] ?? draftOf(schemeById(st, fromId));
          if (!src) return {};
          const dst: Draft | undefined =
            st.drafts[targetId] ??
            draftOf(schemeById(st, targetId)) ??
            (toId
              ? undefined
              : {
                  schemeId: targetId,
                  xinfa: src.xinfa,
                  mode: src.mode,
                  ...(() => {
                    const t = defaultSchemeTitle(
                      siblingsOf(st, src.xinfa),
                      src.xinfa,
                      src.mode
                    );
                    return t ? { title: t } : {};
                  })(),
                  baseVersion: 0,
                  macros: [],
                  ...copyTalentFields(src),
                });
          if (!dst) return {};
          // 目标里已经有同 id 的宏（来回移过）：换一个 id，免得版本对比认错
          const moved = dst.macros.some(m => m.id === macro.id)
            ? { ...macro, id: `${macro.id}-${randSuffix()}` }
            : macro;
          return {
            drafts: {
              ...st.drafts,
              [fromId]: {
                ...src,
                macros: src.macros.filter(m => m.id !== macroId),
              },
              [targetId]: { ...dst, macros: [...dst.macros, moved] },
            },
          };
        });
        return targetId;
      },
      /**
       * 删除一个方案（一套宏）和它所有版本。亲友团里会同步删除。
       * 面板里正在看它的角色，回到这个心法的第一个方案
       */
      deleteScheme: (schemeId: string) =>
        update(s => {
          const drafts = { ...s.drafts };
          delete drafts[schemeId];
          const activeSet: ProtoState["activeSet"] = {};
          for (const [charId, byXinfa] of Object.entries(s.activeSet)) {
            const kept = Object.fromEntries(
              Object.entries(byXinfa).filter(([, id]) => id !== schemeId)
            );
            if (Object.keys(kept).length) activeSet[charId] = kept;
          }
          return {
            schemes: s.schemes.filter(x => x.id !== schemeId),
            drafts,
            activeSet,
            pendingConflict:
              s.pendingConflict?.schemeId === schemeId
                ? null
                : s.pendingConflict,
          };
        }),
      discardDraft: (schemeId: string) =>
        update(s => {
          const drafts = { ...s.drafts };
          delete drafts[schemeId];
          return { drafts };
        }),
      /**
       * 改方案标题：直接生效，不产生新版本，也不影响角色的同步状态。
       * 空字符串表示恢复默认标题。方案还没保存时，标题先存在草稿里。
       */
      renameScheme: (schemeId: string, title: string) =>
        update(s => {
          const t = title.trim() || undefined;
          if (s.schemes.some(x => x.id === schemeId)) {
            return {
              schemes: s.schemes.map(x =>
                x.id === schemeId ? { ...x, title: t } : x
              ),
            };
          }
          const draft = s.drafts[schemeId];
          if (!draft) return {};
          return {
            drafts: { ...s.drafts, [schemeId]: { ...draft, title: t } },
          };
        }),
      /** 返回 "saved" 或 "conflict" */
      saveDraft: (schemeId: string, note: string): "saved" | "conflict" => {
        const s = stateRef.current;
        const draft = s.drafts[schemeId];
        if (!draft) return "saved";
        const scheme = s.schemes.find(x => x.id === schemeId);
        const last = latest(scheme);
        if (s.simulateConflict && last) {
          patch({
            pendingConflict: { schemeId, rival: rivalEdit(last), note },
          });
          return "conflict";
        }
        // 编辑期间这个方案在别处存了新版本：面板里加了宏、另一个窗口或亲友同步下来。
        // 草稿不写进 data.json，面板看不到它，所以在这里拦住，让用户选，不悄悄盖掉。
        if (last && draft.baseVersion < last.version) {
          const base = scheme?.versions.find(
            v => v.version === draft.baseVersion
          ) ?? {
            version: 0,
            macros: [],
            talents: defaultTalents(),
            note: "",
            authorId: last.authorId,
            at: last.at,
          };
          patch({ pendingConflict: { schemeId, rival: last, note, base } });
          return "conflict";
        }
        commitDraft(draft, note);
        return "saved";
      },
      /**
       * 给一个方案加一段宏：「我的角色」和面板里新建宏时用。
       * schemeId 是已保存的方案：在最新版本后面加上这段宏，存成新版本；
       * 方案正在编辑、有没保存的修改时返回 "draft"，不动草稿。
       * schemeId 为空：在这个心法下新建一个方案，存成 v1，只有这段宏
       */
      addMacro: (
        schemeId: string | null,
        xinfa: string,
        mode: Mode,
        macro: Macro
      ): { result: "created" | "added" | "draft"; schemeId: string } => {
        const s = stateRef.current;
        const scheme = schemeById(s, schemeId);
        const last = latest(scheme);
        if (scheme && last) {
          if (s.drafts[scheme.id])
            return { result: "draft", schemeId: scheme.id };
          commitDraft(
            {
              schemeId: scheme.id,
              xinfa: scheme.xinfa,
              mode: scheme.mode,
              baseVersion: last.version,
              macros: [...last.macros, macro],
              ...copyTalentFields(last),
            },
            tx("新增宏「{0}」", macro.name)
          );
          return { result: "added", schemeId: scheme.id };
        }
        // 宏有名字：方案名字就用它，不再自动起「心法 · 模式 2」
        const id = newSchemeId(xinfa);
        commitDraft(
          {
            schemeId: id,
            xinfa,
            mode,
            baseVersion: 0,
            macros: [macro],
            talents: defaultTalents(),
          },
          tx("新建")
        );
        return { result: "created", schemeId: id };
      },
      /**
       * 面板里改一段宏（图标、名称、说明、内容）：换掉最新版本里同 id 的宏，存成新版本。
       * 方案正在管理窗口里编辑、有没保存的修改时返回 "draft"，不动草稿；
       * 宏已经不在了（被删或亲友同步下来）返回 "missing"
       */
      updateMacro: (
        schemeId: string,
        macro: Macro
      ): "saved" | "draft" | "missing" => {
        const s = stateRef.current;
        const scheme = schemeById(s, schemeId);
        const last = latest(scheme);
        if (!scheme || !last || !last.macros.some(m => m.id === macro.id))
          return "missing";
        if (s.drafts[scheme.id]) return "draft";
        commitDraft(
          {
            schemeId: scheme.id,
            xinfa: scheme.xinfa,
            mode: scheme.mode,
            baseVersion: last.version,
            macros: last.macros.map(m => (m.id === macro.id ? macro : m)),
            ...copyTalentFields(last),
          },
          tx("修改宏「{0}」", macro.name)
        );
        return "saved";
      },
      /**
       * 面板里直接新建：不经过管理窗口，填好的内容直接存成 v1，说明写「新建」。
       * 总是新建一个方案，返回它的 id。有宏名时方案名字用宏名；
       * 只有奇穴时自动起「心法 · 模式 2」，方案库里几个方案才分得开
       */
      createScheme: (
        xinfa: string,
        mode: Mode,
        init: { macros?: Macro[]; talents?: number[] }
      ): string => {
        const s = stateRef.current;
        const id = newSchemeId(xinfa);
        const title = init.macros?.some(m => m.name.trim())
          ? undefined
          : defaultSchemeTitle(siblingsOf(s, xinfa), xinfa, mode);
        commitDraft(
          {
            schemeId: id,
            xinfa,
            mode,
            ...(title ? { title } : {}),
            baseVersion: 0,
            macros: init.macros ?? [],
            talents: init.talents ?? defaultTalents(),
          },
          tx("新建")
        );
        return id;
      },
      resolveConflict: (choice: "mine" | "theirs") => {
        const s = stateRef.current;
        const pc = s.pendingConflict;
        if (!pc) return;
        const draft = s.drafts[pc.schemeId];
        update(st => {
          let schemes = appendVersion(st.schemes, pc.schemeId, pc.rival);
          if (choice === "mine" && draft) {
            schemes = appendVersion(schemes, pc.schemeId, {
              version: pc.rival.version + 1,
              macros: draft.macros,
              ...copyTalentFields(draft),
              note:
                pc.rival.authorId === ME_ID
                  ? tx("{0}（覆盖了 v{1}）", pc.note, pc.rival.version)
                  : tx(
                      "{0}（覆盖了 {1} 的 v{2}）",
                      pc.note,
                      memberName(st, pc.rival.authorId),
                      pc.rival.version
                    ),
              authorId: ME_ID,
              at: new Date().toISOString(),
            });
          }
          const drafts = { ...st.drafts };
          delete drafts[pc.schemeId];
          return {
            schemes,
            drafts,
            pendingConflict: null,
            simulateConflict: false,
          };
        });
      },

      // 角色
      addCharacter: (c: Omit<Character, "id" | "ownerId" | "synced">) => {
        const id = `c${Date.now()}${randSuffix()}`;
        update(s => ({
          characters: [
            ...s.characters,
            {
              ...c,
              id,
              ownerId: ME_ID,
              synced: {},
              avatar: c.avatar ?? {
                kind: "preset",
                mood: nextMood(s.characters.filter(x => x.ownerId === ME_ID)),
              },
            },
          ],
          activeCharId: id,
        }));
        return id;
      },
      /**
       * 改名、改服务器，或改门派、心法、流派。同步记录按心法存，改回去自动恢复。
       * restored：新加的心法里有以前的同步记录
       */
      updateCharacter: (
        id: string,
        p: Partial<
          Pick<Character, "name" | "server" | "school" | "only" | "liupai">
        >
      ): { restored: boolean } => {
        const char = stateRef.current.characters.find(c => c.id === id);
        if (!char) return { restored: false };
        const next: Character = {
          ...char,
          ...(p.name ? { name: p.name } : {}),
          ...(p.server ? { server: p.server } : {}),
          ...(p.school !== undefined ? { school: p.school } : {}),
          ...(p.only !== undefined ? { only: p.only } : {}),
          ...(p.liupai !== undefined ? { liupai: p.liupai } : {}),
        };
        const before = xinfasOf(char);
        const after = xinfasOf(next);
        // 同步记录按方案存：新加的心法下有方案同步过，就算恢复了
        const syncedXinfa = new Set(
          Object.keys(char.synced).map(
            sid => schemeById(stateRef.current, sid)?.xinfa
          )
        );
        const restored = after.some(
          x => !before.includes(x) && syncedXinfa.has(x)
        );
        const xinfaChanged = after.join() !== before.join();
        update(s => ({
          characters: s.characters.map(c => (c.id === id ? next : c)),
          // 配装按心法建：角色不再玩的心法，解除关联
          loadouts: xinfaChanged
            ? unlinkLoadouts(s.loadouts, id, after)
            : s.loadouts,
        }));
        return { restored };
      },
      /** 改自己的昵称和头像。所有显示成员的地方都按 id 读取，会一起更新 */
      updateMe: (p: { name?: string; avatar?: CharacterAvatar }) =>
        update(s => ({
          members: s.members.map(m => (m.id === ME_ID ? { ...m, ...p } : m)),
        })),
      renameTeam: (name: string) =>
        update(s => (s.team ? { team: { ...s.team, name } } : {})),
      setCharacterAvatar: (id: string, avatar: CharacterAvatar) =>
        update(s => ({
          characters: s.characters.map(c =>
            c.id === id ? { ...c, avatar } : c
          ),
        })),
      /**
       * 新建配装（原型：生成示例数值）。配装按心法建，charId 可以为空。
       * 同一心法已经有配装时换几件装备，方便对比。返回新配装的 id
       */
      createLoadout: (p: {
        xinfa: string;
        name: string;
        charId: string | null;
        source: LoadoutSource;
        sourceId: string | null;
        /** 新建时改过的附魔和五彩石；不传就用导入的 */
        config?: GearConfig;
        scan?: Seed;
      }): string => {
        const s = stateRef.current;
        const id = `lo${Date.now()}${randSuffix()}`;
        const sameXinfa = Object.values(s.loadouts).some(
          l => l.xinfa === p.xinfa
        );
        const { config, scan, ...rest } = p;
        const made = makeLoadout({
          ...rest,
          id,
          variant: sameXinfa ? id : undefined,
        });
        // 截图建的：按识别出的装备用原版算；当季装备库没加载时退回示例数值，之后照常换成当季
        const fromScan = scan ? loadoutFromSeed(made, scan) : null;
        const lo = fromScan
          ? {
              ...fromScan,
              history: [{ ...made.history[0], dps: fromScan.dps }],
            }
          : config
            ? (() => {
                const next = applyConfig(made, config);
                // 导入时就是这套附魔，历史从改过的秒伤开始
                return {
                  ...next,
                  history: [{ ...made.history[0], dps: next.dps }],
                };
              })()
            : made;
        update(st => ({
          loadouts: { ...st.loadouts, [id]: lo },
          activeLoadoutId: id,
        }));
        return id;
      },
      /** 重新导入：原型里魔盒那边没有改动，所以保留原数值，只更新来源和时间 */
      reimportLoadout: (
        id: string,
        source: LoadoutSource,
        sourceId: string | null
      ) =>
        update(st => {
          const lo = st.loadouts[id];
          if (!lo) return {};
          return {
            loadouts: {
              ...st.loadouts,
              [id]: {
                ...lo,
                importedAt: new Date().toISOString(),
                source,
                sourceId:
                  source === "jx3box" ? (sourceId ?? lo.sourceId) : null,
              },
            },
          };
        }),
      /** 改配装名、改关联角色 */
      updateLoadout: (
        id: string,
        p: { name?: string; charId?: string | null }
      ) =>
        update(st => {
          const lo = st.loadouts[id];
          if (!lo) return {};
          return { loadouts: { ...st.loadouts, [id]: { ...lo, ...p } } };
        }),
      /** 改小附魔、大附魔、五彩石：面板和秒伤一起重算，秒伤变了就记一笔 */
      configureLoadout: (id: string, config: GearConfig) =>
        update(st => {
          const lo = st.loadouts[id];
          if (!lo) return {};
          const next = applyConfig(lo, config);
          const history =
            next.dps === lo.dps
              ? lo.history
              : [
                  ...lo.history,
                  {
                    at: new Date().toISOString(),
                    dps: next.dps,
                    label: tx("改附魔"),
                    kind: "gear" as const,
                  },
                ];
          return { loadouts: { ...st.loadouts, [id]: { ...next, history } } };
        }),
      /**
       * 内置原版计算器带回的结果：装备、面板、装分、秒伤都以计算器为准。
       * 计算器里每改一次就带回一次，这里不记秒伤变化；关掉计算器时由 recordCalcDps 记一笔。
       */
      applyCalcResult: (id: string, r: CalcResult) =>
        update(st => {
          const lo = st.loadouts[id];
          if (!lo || !isNewer(lo, r)) return {};
          return {
            loadouts: { ...st.loadouts, [id]: loadoutFromCalc(lo, r) },
          };
        }),
      /**
       * 关掉计算器时：秒伤和打开时不一样就在秒伤变化里记一笔。
       * first 是这套配装第一次用原版计算器算，数值从估算换成原版
       */
      recordCalcDps: (id: string, fromDps: number, first: boolean) =>
        update(st => {
          const lo = st.loadouts[id];
          if (!lo || lo.dps === fromDps) return {};
          const history = [
            ...lo.history,
            {
              at: new Date().toISOString(),
              dps: lo.dps,
              label: first ? CALC_SWITCH_LABEL : "配装器调整",
              kind: "gear" as const,
            },
          ];
          return { loadouts: { ...st.loadouts, [id]: { ...lo, history } } };
        }),
      removeLoadout: (id: string) =>
        update(st => {
          const list = loadoutList(st);
          // 配装页显示的那套：选中的，选中的不在了就是列表第一套
          const shownId = st.loadouts[st.activeLoadoutId ?? ""]
            ? st.activeLoadoutId
            : (list[0]?.id ?? null);
          const loadouts = { ...st.loadouts };
          delete loadouts[id];
          return {
            loadouts,
            // 删的不是正在看的，不动；删的是正在看的，换成挨着的一套
            activeLoadoutId:
              shownId === id ? pickAfterRemove(list, id) : st.activeLoadoutId,
          };
        }),
      selectLoadout: (activeLoadoutId: string) => patch({ activeLoadoutId }),
      /** 保存配装器的草稿：装备、精炼、镶嵌、附魔、大附魔、五彩石。返回新秒伤 */
      saveGearDraft: (loId: string, draft: GearDraft) => {
        const lo = stateRef.current.loadouts[loId];
        if (!lo) return 0;
        const changes = draftChanges(lo, draft);
        if (!changes.length) return lo.dps;
        const saved = applyDraft(lo, draft);
        const label =
          changes.length === 1
            ? tx("改{0}", changes[0].replace(/ \d$/, ""))
            : tx("改 {0} 处", changes.length);
        const next: Loadout = {
          ...saved,
          history: [
            ...lo.history,
            {
              at: new Date().toISOString(),
              dps: saved.dps,
              label,
              kind: "gear",
              detail: changes.join("、"),
            },
          ],
        };
        update(st => ({ loadouts: { ...st.loadouts, [loId]: next } }));
        return next.dps;
      },
      /** 草稿另存为一套新配装（同心法、不关联角色），原配装不变。返回新配装 id */
      saveGearDraftAs: (loId: string, draft: GearDraft, name: string) => {
        const lo = stateRef.current.loadouts[loId];
        if (!lo) return null;
        const id = `lo${Date.now()}${randSuffix()}`;
        const at = new Date().toISOString();
        const saved = applyDraft(lo, draft);
        const made: Loadout = {
          ...saved,
          id,
          name,
          charId: null,
          importedAt: at,
          history: [
            {
              at,
              dps: saved.dps,
              label: tx("从「{0}」另存", lo.name),
              kind: "import",
            },
          ],
        };
        update(st => ({
          loadouts: { ...st.loadouts, [id]: made },
          activeLoadoutId: id,
        }));
        return id;
      },
      /**
       * 保存备忘录配装器里用原版计算核心算好的配装（next 由 lib/calcEngine.ts loadoutFromEngine 生成）。
       * 第一次用原版算的配装记一笔「换成原版计算器」，之后的秒伤涨跌只和这笔以后的比
       */
      saveEngineGear: (loId: string, next: Loadout, changes: string[]) => {
        const lo = stateRef.current.loadouts[loId];
        if (!lo) return;
        // 旧版本带回过结果的配装也有 calc，但没有当季输入，同样算第一次
        const label = !lo.calc?.input
          ? CALC_SWITCH_LABEL
          : changes.length === 1
            ? tx("改{0}", changes[0])
            : tx("改 {0} 处", changes.length);
        const saved: Loadout = {
          ...next,
          history: [
            ...lo.history,
            {
              at: new Date().toISOString(),
              dps: next.dps,
              label,
              kind: "gear",
              ...(changes.length ? { detail: changes.join("、") } : {}),
            },
          ],
        };
        update(st => ({ loadouts: { ...st.loadouts, [loId]: saved } }));
      },
      /**
       * 把还没按当季算过的配装换成当季（lib/calcEngine.ts seasonSync），按更新时的最新状态算。
       * 只有一笔创建记录的（刚导入、刚新建）直接把这笔改成当季秒伤；
       * 有更早记录的记一笔「换成原版计算器」，秒伤涨跌只和这笔以后的比
       */
      syncLoadoutSeason: (loId: string) =>
        update(st => {
          const lo = st.loadouts[loId];
          if (!lo || !needsSeasonSync(lo)) return {};
          const next = seasonSync(lo);
          if (!next) return {};
          const created =
            lo.history.length === 1 && lo.history[0].kind === "import";
          const history: DpsPoint[] = created
            ? [{ ...lo.history[0], dps: next.dps }]
            : [
                ...lo.history,
                {
                  at: new Date().toISOString(),
                  dps: next.dps,
                  label: CALC_SWITCH_LABEL,
                  kind: "gear",
                },
              ];
          return {
            loadouts: { ...st.loadouts, [loId]: { ...next, history } },
          };
        }),
      /** 另存为一套新配装（同心法、不关联角色），原配装不变。返回新配装 id */
      saveEngineGearAs: (loId: string, next: Loadout, name: string) => {
        const lo = stateRef.current.loadouts[loId];
        if (!lo) return null;
        const id = `lo${Date.now()}${randSuffix()}`;
        const at = new Date().toISOString();
        const made: Loadout = {
          ...next,
          id,
          name,
          charId: null,
          importedAt: at,
          history: [
            {
              at,
              dps: next.dps,
              label: tx("从「{0}」另存", lo.name),
              kind: "import",
            },
          ],
        };
        update(st => ({
          loadouts: { ...st.loadouts, [id]: made },
          activeLoadoutId: id,
        }));
        return id;
      },
      /** 改配装的增益（小药、团队增益、阵眼）。只影响本人看到的估算 */
      setLoadoutBuffs: (loId: string, buffs: BuffSelection) =>
        update(st => {
          const lo = st.loadouts[loId];
          if (!lo) return {};
          return { loadouts: { ...st.loadouts, [loId]: { ...lo, buffs } } };
        }),
      /** 写某个角色的便签。空内容直接清掉 */
      setNote: (charId: string, text: string) =>
        update(st => {
          const notes = { ...st.notes };
          if (text.trim())
            notes[charId] = { text, at: new Date().toISOString() };
          else delete notes[charId];
          return { notes };
        }),
      removeCharacter: (id: string) =>
        update(s => {
          const characters = s.characters.filter(c => c.id !== id);
          const mine = characters.filter(c => c.ownerId === ME_ID);
          // 便签跟着角色删；配装不跟着删，只解除关联
          const notes = { ...s.notes };
          delete notes[id];
          return {
            notes,
            loadouts: unlinkLoadouts(s.loadouts, id),
            characters,
            activeCharId:
              s.activeCharId === id ? (mine[0]?.id ?? "") : s.activeCharId,
          };
        }),

      // 亲友团
      // 创建亲友团：自己已有的角色、方案、配装、记录都保留，成为亲友团的数据
      createTeam: (name: string) =>
        update(s => {
          const self = s.members.find(m => m.id === ME_ID) ?? SEED_MEMBERS[0];
          return {
            team: { name, inviteCode: newInviteCode() },
            members: [
              { ...self, role: "admin", joinedAt: new Date().toISOString() },
            ],
            links: privatizeOwnLinks(s.links),
            dataState: "normal",
          };
        }),
      joinTeam: (code: string): boolean => {
        if (code.trim().toUpperCase() !== SEED_TEAM.inviteCode) return false;
        // 加入亲友团：自己的角色、配装、记录都带进去；
        // 自己建的方案，亲友团里没有同心法同模式的才带进去，有的话用亲友团的
        update(s => {
          const data = seedData();
          const self = s.members.find(m => m.id === ME_ID);
          const mine = s.schemes.filter(
            x =>
              !data.schemes.some(t => t.xinfa === x.xinfa && t.mode === x.mode)
          );
          const myChars = s.characters.filter(c => c.ownerId === ME_ID);
          return {
            ...data,
            members: data.members.map(m =>
              m.id === ME_ID
                ? {
                    ...m,
                    ...(self ? { name: self.name, avatar: self.avatar } : {}),
                    role: "viewer" as Role,
                    joinedAt: new Date().toISOString(),
                  }
                : m
            ),
            characters: [
              ...data.characters.filter(c => c.ownerId !== ME_ID),
              ...myChars,
            ],
            schemes: [...data.schemes, ...mine],
            drafts: Object.fromEntries(
              Object.entries(s.drafts).filter(([id]) =>
                mine.some(x => x.id === id)
              )
            ),
            raidLogs: [...s.raidLogs, ...data.raidLogs],
            blacklist: [...s.blacklist, ...data.blacklist],
            // 自己原来的链接保持原样（没加入时都是仅自己），可以逐条改成亲友团可见
            links: [...privatizeOwnLinks(s.links), ...data.links],
            activeCharId: myChars.some(c => c.id === s.activeCharId)
              ? s.activeCharId
              : (myChars[0]?.id ?? s.activeCharId),
            dataState: "normal",
          };
        });
        return true;
      },
      // 记录：打本记录
      saveRaidLog: (
        input: Omit<RaidLog, "id" | "by" | "updatedAt">,
        id?: string
      ) => {
        const now = new Date().toISOString();
        update(s => ({
          raidLogs: id
            ? s.raidLogs.map(r =>
                r.id === id ? { ...r, ...input, updatedAt: now } : r
              )
            : [
                {
                  ...input,
                  id: `r${Date.now().toString(36)}${randSuffix()}`,
                  by: ME_ID,
                  updatedAt: now,
                },
                ...s.raidLogs,
              ],
        }));
        toast("manager", "success", id ? tx("已保存修改") : tx("已记下"));
      },
      deleteRaidLog: (id: string) => {
        update(s => ({ raidLogs: s.raidLogs.filter(r => r.id !== id) }));
        toast("manager", "success", tx("已删除这条记录"));
      },
      // 记录：避雷名单
      saveBlack: (input: Omit<BlackEntry, "id" | "by" | "at">, id?: string) => {
        update(s => ({
          blacklist: id
            ? s.blacklist.map(b => (b.id === id ? { ...b, ...input } : b))
            : [
                {
                  ...input,
                  id: `b${Date.now().toString(36)}${randSuffix()}`,
                  by: ME_ID,
                  at: new Date().toISOString(),
                },
                ...s.blacklist,
              ],
        }));
        toast(
          "manager",
          "success",
          id ? tx("已保存修改") : tx("已加入避雷名单")
        );
      },
      /** 返回 id 表示本机已确认写入。失败不把新条目送入列表或团队同步。 */
      saveRecordNote: async (id: string | null, draft: NoteDraft) => {
        const createdId = `l${nanoid()}`;
        const at = new Date().toISOString();
        let meta: {
          inTeam: boolean;
          prevVis: LinkVisibility | null;
          nextVis: LinkVisibility;
        } | null = null;
        const savedId = await noteCommit.current(s => {
          const res = recordNoteChange(s, id, draft, createdId, at);
          if (res) {
            const prevVis =
              id === null
                ? null
                : (s.links.find(l => l.id === id)?.visibility ?? null);
            const saved = res.links.find(l => l.id === res.id);
            meta = {
              inTeam: !!s.team,
              prevVis,
              nextVis: saved?.visibility ?? "private",
            };
          }
          return res;
        });
        if (savedId) {
          const m = meta as {
            inTeam: boolean;
            prevVis: LinkVisibility | null;
            nextVis: LinkVisibility;
          } | null;
          const msg =
            id === null
              ? m?.inTeam
                ? m.nextVis === "team"
                  ? tx("已记下 · 亲友团可见")
                  : tx("已记下 · 仅自己可见")
                : tx("已记下")
              : m?.inTeam && m.prevVis && m.prevVis !== m.nextVis
                ? m.nextVis === "team"
                  ? tx("已保存 · 已对亲友团可见")
                  : tx("已保存 · 已改为仅自己可见")
                : tx("已保存修改");
          toast("manager", "success", msg);
        }
        return savedId;
      },
      /** 修改单条笔记可见范围，同样等待本机写盘确认。 */
      setRecordNoteVisibility,
      // 记录：链接。返回实际加了几条（已有的地址跳过）
      addLinks: (urls: string[], visibility: LinkVisibility) => {
        if (!canWriteRecordNote(stateRef.current)) return 0;
        const have = new Set(
          visibleLinks(stateRef.current.links, ME_ID).map(l => l.url)
        );
        const fresh = urls.filter(u => !have.has(u));
        const added = fresh.length;
        const now = Date.now();
        const items: SharedLink[] = fresh.map((url, i) => ({
          id: `l${(now + i).toString(36)}${randSuffix()}`,
          url,
          title: autoTitle(url),
          by: ME_ID,
          at: new Date(now - i).toISOString(),
          visibility: stateRef.current.team ? visibility : "private",
        }));
        if (added) update(st => ({ links: [...items, ...st.links] }));
        const dup = urls.length - added;
        if (added)
          toast(
            "manager",
            "success",
            dup
              ? tx("已添加 {0} 条，{1} 条已经在列表里", added, dup)
              : added > 1
                ? tx("已添加 {0} 条链接", added)
                : tx("已添加链接")
          );
        else toast("manager", "info", tx("这条链接已经在列表里"));
        return added;
      },
      /** 记录：链接页里直接放图片，每张一条 */
      addLinkImages: (
        items: { image: NoteImage; title: string }[],
        visibility: LinkVisibility
      ) => {
        if (!items.length || !canWriteRecordNote(stateRef.current)) return;
        const now = Date.now();
        const fresh: SharedLink[] = items.map((it, i) => ({
          id: `l${(now + i).toString(36)}i${randSuffix()}`,
          url: "",
          title: it.title,
          by: ME_ID,
          at: new Date(now - i).toISOString(),
          visibility: stateRef.current.team ? visibility : "private",
          image: it.image,
        }));
        update(st => ({ links: [...fresh, ...st.links] }));
        toast(
          "manager",
          "success",
          items.length > 1
            ? tx("已添加 {0} 张图片", items.length)
            : tx("已添加图片")
        );
      },
      saveLink: (
        id: string,
        input: Pick<SharedLink, "title" | "url" | "visibility" | "note">
      ) => {
        let saved = false;
        flushSync(() =>
          update(s => {
            const matches = s.links.filter(l => l.id === id);
            if (matches.length !== 1 || !canWriteRecordNote(s, matches[0]))
              return {};
            saved = true;
            return {
              links: s.links.map(l => {
                if (l.id !== id) return l;
                const next = {
                  ...l,
                  title: input.title,
                  url: input.url,
                  note: input.note,
                  visibility: s.team ? input.visibility : ("private" as const),
                };
                // 旧动作仍能修改新笔记，不让 body 留着旧内容而遮住刚保存的备注。
                if (l.body !== undefined) {
                  next.body = input.note ?? "";
                  if (input.url && !next.body.includes(input.url))
                    next.body += `${next.body ? "\n\n" : ""}${input.url}`;
                  if (next.body !== l.body) next.imageOffsets = undefined;
                }
                return next;
              }),
            };
          })
        );
        if (saved && !isDataHold())
          toast("manager", "success", tx("已保存修改"));
      },
      deleteLink: async (id: string) => {
        const deleted = await noteCommit.current(s => {
          const matches = s.links.filter(l => l.id === id);
          if (matches.length !== 1 || !canWriteRecordNote(s, matches[0]))
            return null;
          return { id, links: s.links.filter(l => l.id !== id) };
        });
        if (deleted) toast("manager", "success", tx("已删除笔记"));
        return !!deleted;
      },
      deleteBlack: (id: string) => {
        update(s => ({ blacklist: s.blacklist.filter(b => b.id !== id) }));
        toast("manager", "success", tx("已移出避雷名单"));
      },
      setRole: (memberId: string, role: Role) =>
        update(s => ({
          members: s.members.map(m => (m.id === memberId ? { ...m, role } : m)),
        })),
      removeMember: (memberId: string) =>
        update(s => ({
          members: s.members.filter(m => m.id !== memberId),
          characters: s.characters.filter(c => c.ownerId !== memberId),
        })),
      regenerateInvite: () =>
        update(s =>
          s.team ? { team: { ...s.team, inviteCode: newInviteCode() } } : {}
        ),
    };
  }, [patch, update, stateRef, noteCommit]);
}

export type ProtoActions = ReturnType<typeof useActions>;

const Ctx = createContext<{ state: ProtoState; actions: ProtoActions } | null>(
  null
);

export function ProtoProvider({
  children,
  initial,
}: {
  children: ReactNode;
  initial?: Partial<ProtoState>;
}) {
  const [state, dispatch] = useReducer(reducer, {
    ...initialState,
    ...(IS_DESKTOP ? desktopInitial() : {}),
    ...initial,
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  /**
   * 一键更新安装前锁定数据（见 lib/update/hold.ts）：这时会改到 data.json 的操作不生效，
   * 免得改了却没写进文件、更新后丢了。只改界面的操作（切页面、提示）照常。
   * 读文件得到的内容走 useDesktopData 里原来的 dispatch，不受影响
   */
  const gated = useCallback<React.Dispatch<Action>>(a => {
    if (isDataHold()) {
      const cur = stateRef.current;
      const next = reducer(cur, a);
      if (PERSIST_KEYS.some(k => next[k] !== cur[k])) {
        notifyHoldBlocked();
        return;
      }
    }
    dispatch(a);
  }, []);
  const noteCommit = useRef<CommitNote>(async () => null);
  const actions = useActions(gated, stateRef, noteCommit);
  const ready = useDesktopData(state, stateRef, dispatch, actions, noteCommit);
  useEffect(() => {
    let last = 0;
    return onHoldBlocked(() => {
      if (Date.now() - last < 3000) return;
      last = Date.now();
      actions.toast(
        WINDOW_LABEL === "panel" ? "panel" : "manager",
        "info",
        tx("正在安装更新，这次的改动没有保存")
      );
    });
  }, [actions]);
  // 便签存到本地，刷新后还在
  useEffect(() => {
    try {
      localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes));
      localStorage.removeItem(GLOBAL_NOTE_KEY);
      localStorage.removeItem(OLD_NOTES_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.notes]);
  useEffect(() => {
    if (IS_DESKTOP) return;
    try {
      localStorage.setItem(RECORD_NOTES_KEY, JSON.stringify(state.links));
    } catch {
      // 存储不可用或超额时仍可导出当前内存数据。
    }
  }, [state.links]);
  // 关注的心法存到本地；没改过时不写，继续用默认值
  useEffect(() => {
    try {
      if (state.followedXinfa)
        localStorage.setItem(FOLLOW_KEY, JSON.stringify(state.followedXinfa));
      else localStorage.removeItem(FOLLOW_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.followedXinfa]);
  // 面板位置存到本地；默认位置不写
  useEffect(() => {
    try {
      const { x, y } = state.panelOffset;
      if (x || y)
        localStorage.setItem(
          PANEL_POS_KEY,
          JSON.stringify({ platform: state.platform, x, y })
        );
      else localStorage.removeItem(PANEL_POS_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.panelOffset, state.platform]);
  // 面板大小存到本地；默认大小不写
  useEffect(() => {
    try {
      const sz = state.panelSize;
      if (sz) localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(sz));
      else localStorage.removeItem(PANEL_SIZE_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.panelSize]);
  // 侧栏顺序存到本地；默认顺序不写
  useEffect(() => {
    try {
      if (state.navOrder)
        localStorage.setItem(NAV_KEY, JSON.stringify(state.navOrder));
      else localStorage.removeItem(NAV_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.navOrder]);
  // 托盘提示看过一次就记下来，刷新后也不再出现
  useEffect(() => {
    try {
      if (state.coachSeen) localStorage.setItem(COACH_KEY, "1");
      else localStorage.removeItem(COACH_KEY);
    } catch {
      /* 浏览器禁用本地存储时，只在本次打开期间记住 */
    }
  }, [state.coachSeen]);
  const value = useMemo(() => ({ state, actions }), [state, actions]);
  // 桌面版读到 data.json 之前不显示，避免先闪一下空界面
  if (!ready) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/**
 * 桌面版：启动时读 data.json；要保存的字段变了就在 300ms 后写回；
 * 另一个窗口保存后重新读取。网页原型里什么都不做，直接返回 true。
 */
function useDesktopData(
  state: ProtoState,
  stateRef: React.MutableRefObject<ProtoState>,
  dispatch: React.Dispatch<Action>,
  actions: ProtoActions,
  noteCommit: React.MutableRefObject<CommitNote>
) {
  const [ready, setReady] = useState(!IS_DESKTOP);
  /** 文件里现在的内容。读到的和要写的一样时不写，避免两个窗口来回通知 */
  const lastJson = useRef<string | null>(null);

  /**
   * 另一个窗口写了文件，本窗口也有没写进文件的改动：按条目合并，
   * 只保留本窗口改过的条目，其余用文件里的。返回合并后要写回的内容。
   */
  const mergeFrom = (raw: string, theirs: Partial<ProtoState>) => {
    const base = (lastJson.current && parseData(lastJson.current)) || {};
    const mine = parseData(serializeData(stateRef.current)) ?? {};
    const merged = mergePersisted(
      base as Record<string, unknown>,
      mine as Record<string, unknown>,
      theirs as Record<string, unknown>,
      MERGE_RECORD_KEYS
    ) as Partial<ProtoState>;
    lastJson.current = raw;
    dispatch({ type: "patch", patch: merged });
    // React 下一次渲染才更新 stateRef。先写进去，紧接着的写盘和检查才用得上合并结果
    stateRef.current = { ...stateRef.current, ...merged };
    return serializeData(stateRef.current);
  };

  useEffect(() => {
    if (!IS_DESKTOP) return;
    let alive = true;
    let first = true;
    const pull = async () => {
      try {
        const raw = await loadData();
        if (!alive) return;
        // 文件没变（比如弹出面板时补读一次）：不刷新界面
        if (!first && raw && raw === lastJson.current) return;
        const data = raw ? parseData(raw) : null;
        if (raw && data) {
          const dirty =
            !first &&
            lastJson.current !== null &&
            serializeData(stateRef.current) !== lastJson.current;
          if (dirty) mergeFrom(raw, data);
          else {
            lastJson.current = raw;
            dispatch({ type: "patch", patch: data });
            // 和 mergeFrom 一样先写进 stateRef：React 下一次渲染前就有写盘（比如一键更新前的写盘）时，
            // 不能拿旧数据配上新的 lastJson，把另一个窗口刚写进文件的内容盖掉
            stateRef.current = { ...stateRef.current, ...data };
          }
        } else if (first) {
          // 没有文件（第一次打开）或文件读不出来：从空数据开始，没改动就不写
          lastJson.current = serializeData(stateRef.current);
          if (raw) {
            const name = await backupData().catch(() => null);
            if (WINDOW_LABEL === "manager")
              actions.toast(
                "manager",
                "error",
                name
                  ? tx("数据文件读不出来，已另存为 {0}，现在从空白开始", name)
                  : tx("数据文件读不出来，现在从空白开始")
              );
          }
        }
      } catch (err) {
        console.error("读取数据失败", err);
      }
      first = false;
      if (alive) setReady(true);
    };
    /**
     * 补读一次文件。窗口隐藏时系统可能推迟处理「另一个窗口保存了」的通知，
     * 所以面板弹出、窗口重新获得焦点或变成可见时再读一次。
     * 本窗口还有没写进文件的改动时不读，免得盖掉刚改的内容。
     */
    const refresh = () => {
      if (first) return;
      if (serializeData(stateRef.current) !== lastJson.current) return;
      void pull();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    void pull();
    const offHold = installPanelHoldListener();
    const off = onDataChanged(() => void pull());
    const offShown = WINDOW_LABEL === "panel" ? onPanelShown(refresh) : null;
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      offHold();
      void off.then(f => f());
      void offShown?.then(f => f());
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatch]);

  const persisted = PERSIST_KEYS.map(k => state[k]);
  /** 同一时间只跑一次写盘：防抖写盘和更新前的写盘不会互相冲突 */
  const lock = useRef<Promise<unknown>>(Promise.resolve());
  const withLock = <T,>(fn: () => Promise<T>): Promise<T> => {
    const p = lock.current.then(fn, fn);
    lock.current = p.catch(() => undefined);
    return p;
  };
  /**
   * 把还没写进文件的改动写进 data.json。写好了或本来就没有改动返回 true，写失败返回 false。
   * 写之前读一次文件：另一个窗口刚写过、通知还没到时先合并，不用旧数据盖掉。
   * 写入时带上读到的内容，两个窗口同时写时后到的那个会收到冲突，重新读、合并再写。
   *
   * strict（一键更新前用）：写完再看一眼，写的时候又有新改动就接着写，直到没有为止；
   * 读不到文件时不写（不带比较的写入可能盖掉另一个窗口刚写的内容），返回 false；失败不弹提示，
   * 由更新弹窗说明
   */
  const persistNow = (strict = false): Promise<boolean> =>
    withLock(async () => {
      const tries = strict ? 8 : 4;
      for (let attempt = 0; attempt < tries; attempt++) {
        let json = serializeData(stateRef.current);
        if (json === lastJson.current) return true;
        let raw: string | null | undefined;
        try {
          raw = await loadData();
        } catch {
          if (strict) return false;
          raw = undefined; // 读不了就不比较，照常写
        }
        const theirs = raw && raw !== lastJson.current ? parseData(raw) : null;
        if (raw && theirs) {
          json = mergeFrom(raw, theirs);
          if (json === raw) {
            if (strict) continue;
            return true;
          }
        }
        if (json === lastJson.current) {
          if (strict) continue;
          return true;
        }
        try {
          await saveData(json, raw === undefined ? undefined : (raw ?? ""));
          lastJson.current = json;
          if (strict) continue;
          return true;
        } catch (err) {
          if (isSaveConflict(err) && attempt < tries - 1) continue;
          console.error("保存数据失败", err);
          if (!strict)
            actions.toast(
              WINDOW_LABEL === "panel" ? "panel" : "manager",
              "error",
              tx("保存失败，这次的改动没有写进文件")
            );
          return false;
        }
      }
      return false;
    });
  // 显式保存不能像背景更新那样等 300ms。先写盘再发布这一条；失败可在原稿上重试。
  // 使用同一把锁和 expected 比较，其他窗口的数据及写入期间本窗口的其他改动均保留。
  noteCommit.current = change =>
    withLock(async () => {
      if (!ready) return null;
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          const raw = IS_DESKTOP ? await loadData() : null;
          if (isDataHold()) {
            notifyHoldBlocked();
            return null;
          }
          if (raw && raw !== lastJson.current) {
            const theirs = parseData(raw);
            if (!theirs) return null;
            mergeFrom(raw, theirs);
          }
          const current = stateRef.current;
          const next = change(current);
          if (!next) return null;
          if (IS_DESKTOP) {
            const json = serializeData({ ...current, links: next.links });
            try {
              await saveData(json, raw ?? "");
            } catch (e) {
              if (isSaveConflict(e)) continue;
              throw e;
            }
            lastJson.current = json;
          } else {
            localStorage.setItem(RECORD_NOTES_KEY, JSON.stringify(next.links));
          }
          // 仅替换事务涉及的 id，而不是以写盘前的数组覆盖其他笔记。
          const item = next.links.find(l => l.id === next.id);
          const commit = (s: ProtoState) => ({
            links: !item
              ? s.links.filter(l => l.id !== next.id)
              : s.links.some(l => l.id === next.id)
                ? s.links.map(l => (l.id === next.id ? item : l))
                : [item, ...s.links],
          });
          flushSync(() => dispatch({ type: "update", fn: commit }));
          return next.id;
        }
      } catch (err) {
        console.error("写入笔记失败", err);
      }
      return null;
    });
  // 一键更新前的写盘。数据还没读进来时这个窗口不会有改动，也不能写（会用空数据盖掉文件）
  const strictRef = useRef<() => Promise<boolean>>(() => Promise.resolve(true));
  strictRef.current = () => (ready ? persistNow(true) : Promise.resolve(true));
  useEffect(() => {
    if (!IS_DESKTOP) return;
    return registerStrictFlush(() => strictRef.current());
  }, []);
  useEffect(() => {
    if (!IS_DESKTOP || !ready) return;
    const t = window.setTimeout(() => void persistNow(), 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, ...persisted]);

  return ready;
}

/**
 * 是否在亲友团里。头像等通用组件用它判断要不要显示管理员皇冠；
 * 不在 ProtoProvider 里时返回 false，不报错。
 */
export function useInTeam() {
  return !!useContext(Ctx)?.state.team;
}
export function useProto() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useProto must be used inside ProtoProvider");
  return v;
}

/** 新角色默认用一个自己还没用过的黄鸡表情；全部用过就按顺序轮换 */
export function nextMood(mine: Character[]): HuangjiMood {
  const used = new Set(
    mine.flatMap(c => (c.avatar?.kind === "preset" ? [c.avatar.mood] : []))
  );
  const free = HUANGJI_MOODS.find(m => !used.has(m.key));
  return free
    ? free.key
    : HUANGJI_MOODS[mine.length % HUANGJI_MOODS.length].key;
}
