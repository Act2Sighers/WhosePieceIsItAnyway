// アビリティの一覧。中身は分類ごとのファイルにあり、ここで一覧に足す（docs/story-abilities.md の順に実装する）。
import { DIRECTION_ABILITIES } from './directions';
import { EASE_ABILITIES } from './ease';
import { LEARN_ABILITIES } from './learn';
import { LONGING_ABILITIES } from './longing';
import { MORPH_ABILITIES } from './morph';
import { FLAME_ABILITIES } from './flame';
import { PROMOTE_ABILITIES } from './promote';
import { PAWN_ABILITIES } from './pawns';
import type { AbilityDef } from './types';

const LIST: AbilityDef[] = [];
const BY_ID = new Map<string, AbilityDef>();

/** 一覧に足す（分類ごとのファイルから呼ぶ。id・名前の重なりや直列の段階の抜けはここで確かめる） */
export function registerAbilities(defs: readonly AbilityDef[]) {
  for (const d of defs) {
    if (BY_ID.has(d.id)) throw new Error(`アビリティの id が重なっています：${d.id}`);
    if (LIST.some((x) => x.name === d.name)) throw new Error(`アビリティの名前が重なっています：${d.name}`);
    LIST.push(d);
    BY_ID.set(d.id, d);
  }
  checkSeries();
}

/** 直列の段階は 1 から抜けなく並ぶこと */
function checkSeries() {
  const tiers = new Map<string, number[]>();
  for (const d of LIST) if (d.series) tiers.set(d.series.key, [...(tiers.get(d.series.key) ?? []), d.series.tier]);
  for (const [key, ts] of tiers) {
    const sorted = [...ts].sort((a, b) => a - b);
    if (sorted.some((t, i) => t !== i + 1)) throw new Error(`直列の段階が抜けているか重なっています：${key}（${sorted.join(',')}）`);
  }
}

export function allAbilities(): readonly AbilityDef[] {
  return LIST;
}

export function abilityById(id: string): AbilityDef | undefined {
  return BY_ID.get(id);
}

/** 分類の一覧（一覧に足した順） */
export function abilityGroups(): string[] {
  return [...new Set(LIST.map((d) => d.group))];
}

export function abilitiesOfGroup(group: string): AbilityDef[] {
  return LIST.filter((d) => d.group === group);
}

registerAbilities(LEARN_ABILITIES);
registerAbilities(DIRECTION_ABILITIES);
registerAbilities(EASE_ABILITIES);
registerAbilities(LONGING_ABILITIES);
registerAbilities(MORPH_ABILITIES);
registerAbilities(FLAME_ABILITIES);
registerAbilities(PROMOTE_ABILITIES);
registerAbilities(PAWN_ABILITIES);
