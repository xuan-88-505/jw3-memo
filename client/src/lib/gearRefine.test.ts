import { describe, expect, it } from "vitest";
import type { CalcInput, CalcSlotInput } from "../data/calcTypes";
import type { EquipDef } from "../data/equip";
import {
  equipSlot,
  itemOf,
  seedLoadoutZixia,
  type GearSlot,
} from "../data/gear";
import {
  normSlot,
  seedInput,
  swapEquip,
  type CalcCatalog,
  type CalcEquip,
} from "./calcEngine";

const ordinary: CalcEquip = {
  id: 101,
  装备名称: "测试普通武器",
  所属门派: "通用",
  装备主属性: "根骨",
  装备品级: 30000,
  装备类型: "普通",
  装备增益: [],
  镶嵌孔数组: [{ 镶嵌类型: "会心" }, { 镶嵌类型: "破防" }],
  最大精炼等级: 6,
};
const orange: CalcEquip = {
  ...ordinary,
  id: 102,
  装备名称: "测试橙武",
  装备类型: "橙武",
  最大精炼等级: 8,
};
const capped: CalcEquip = { ...ordinary, id: 103, 最大精炼等级: 4 };
const input: CalcInput = {
  slots: { _12: { id: ordinary.id, refine: 6, gems: [6, 7], enchant: 501 } },
  stone: null,
  big: { hat: 0, coat: 0, belt: 0, wrist: 0, shoes: 0 },
  battle: {
    loop: "test",
    target: "木桩",
    buffOn: false,
    formation: "",
    foods: [],
    team: [],
    latency: 0,
  },
};
const cat: CalcCatalog = {
  v: 1,
  xf: "zxg",
  name: "紫霞功",
  gongfa: "内功",
  main: "根骨",
  slotPart: { _12: "武器" },
  equips: { 武器: [ordinary, orange, capped] },
  attrNames: {},
  enchants: [
    {
      id: 501,
      附魔名称: "测试附魔",
      附魔效果简写: "会心",
      附魔支持部位: ["武器"],
    },
  ],
  stones: {},
  team: [],
  formations: [],
  foods: [],
  loops: [],
  targets: [],
  defaults: input,
  defaultTalents: [],
};
const prev = (id = ordinary.id, refine = 2): CalcSlotInput => ({
  id,
  refine,
  gems: [0, 7],
  enchant: 501,
});

const def = (e: CalcEquip): EquipDef => ({
  id: e.id,
  name: e.装备名称,
  type: e.装备类型 === "橙武" ? "橙武" : "普通",
  ilvl: e.装备品级,
  iconId: 0,
  effect: "",
  main: "根骨",
  school: "通用",
  stats: [],
  holes: ["会心", "破防"],
  weaponDmg: 0,
  source: null,
});
const slot = (e: CalcEquip | null = ordinary, refine = 2): GearSlot => ({
  key: "weapon",
  label: "主武器",
  short: "剑",
  group: "武器",
  def: e ? def(e) : null,
  refine,
  gems: [0, 7],
  enchant: "test-enchant",
  item: itemOf(def(e ?? ordinary), refine, [0, 7]),
});

describe("native 手动换装 swapEquip", () => {
  it.each([0, 2, 6])(
    "普通精 %i 换橙武默认精 8，原孔宝石与小附魔不变",
    refine => {
      const before = prev(ordinary.id, refine);
      const snapshot = structuredClone(before);
      expect(swapEquip(cat, "_12", before, orange)).toEqual({
        ...before,
        id: orange.id,
        refine: 8,
      });
      expect(before).toEqual(snapshot);
    }
  );

  it.each([ordinary, capped])(
    "橙武换普通按新装备上限 $最大精炼等级 而不是沿用手调",
    e => {
      expect(swapEquip(cat, "_12", prev(orange.id, 1), e)).toEqual({
        ...prev(),
        id: e.id,
        refine: e.最大精炼等级,
      });
    }
  );

  it("不同 ID 的同名装备仍视为换装", () => {
    const renamed = { ...capped, 装备名称: ordinary.装备名称 };
    expect(swapEquip(cat, "_12", prev(), renamed).refine).toBe(4);
  });

  it.each([ordinary, orange])("同一件重选保留手调精炼、宝石及附魔", e => {
    const before = prev(e.id, 1);
    expect(swapEquip(cat, "_12", before, { ...e })).toEqual(before);
  });

  it.each([ordinary, orange, capped])(
    "空槽新选装备默认其上限 $最大精炼等级",
    e => {
      expect(swapEquip(cat, "_12", null, e)).toMatchObject({
        id: e.id,
        refine: e.最大精炼等级,
        gems: [6, 6],
        enchant: null,
      });
    }
  );

  it("新增孔继续沿用旧的补孔规则，不顺带拉满已有宝石", () => {
    const three = {
      ...orange,
      镶嵌孔数组: [...orange.镶嵌孔数组!, { 镶嵌类型: "无双" }],
    };
    const local = { ...cat, equips: { 武器: [ordinary, three] } };
    expect(swapEquip(local, "_12", prev(), three)).toEqual({
      id: orange.id,
      refine: 8,
      gems: [0, 7, 7],
      enchant: 501,
    });
  });
});

describe("非 native 手动换装 equipSlot", () => {
  it("普通换橙武与橙武换普通均默认最大精炼，不改变宝石和附魔", () => {
    const before = slot();
    const next = equipSlot(before, def(orange));
    expect(next).toMatchObject({
      refine: 8,
      gems: [0, 7],
      enchant: before.enchant,
    });
    expect(next.item.detail).toBe("精 8 · 镶 0/7");
    const back = equipSlot({ ...next, refine: 1 }, def(ordinary));
    expect(back).toMatchObject({
      refine: 6,
      gems: [0, 7],
      enchant: before.enchant,
    });
    expect(before.refine).toBe(2);
  });

  it.each([ordinary, orange])("同 ID 的装备重新选择不覆盖手调", e => {
    const before = slot(e, 1);
    expect(equipSlot(before, { ...def(e) })).toEqual(before);
  });

  it("空槽新选橙武默认精 8", () => {
    expect(equipSlot(slot(null), def(orange))).toMatchObject({
      refine: 8,
      gems: [0, 7],
      enchant: "test-enchant",
    });
  });
});

describe("读取／打开配装不属于手动换装", () => {
  it("normSlot 不把已存的低精炼橙武自动拉满", () => {
    expect(normSlot(cat, "_12", prev(orange.id, 3))).toEqual(
      prev(orange.id, 3)
    );
  });

  it("再次打开已存 native 配装保留精炼、宝石、附魔且不改原快照", () => {
    const saved = { ...input, slots: { _12: prev(orange.id, 3) } };
    const lo = seedLoadoutZixia();
    lo.calc = { at: "test", roleId: "", sig: "test", input: saved };
    const snapshot = structuredClone(saved);
    expect(seedInput(lo, cat).input.slots._12).toEqual(saved.slots._12);
    expect(saved).toEqual(snapshot);
  });

  it("读取旧配装找到同件装备时保留原精炼和宝石", () => {
    const lo = seedLoadoutZixia();
    lo.calc = undefined;
    lo.slots = lo.slots.map(s => (s.key === "weapon" ? slot(orange, 3) : s));
    expect(seedInput(lo, cat).input.slots._12).toEqual({
      id: orange.id,
      refine: 3,
      gems: [0, 7],
      enchant: null,
    });
    expect(lo.slots.find(s => s.key === "weapon")?.refine).toBe(3);
  });
});
