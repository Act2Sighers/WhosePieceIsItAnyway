// アビリティの決まり：付けられるかどうかの判定・付ける処理・戦闘への変換・使用コスト・値段。
// 店・付ける窓口・出撃準備（と、後で作るボーナス・アビリティの抽選）は、ここの判定を共有する。
import type { PieceId, Vec } from '../../core/pieces';
import type { MorphKey, MorphPart, UnitMods } from '../../core/types';
import { pieceCost } from '../run/tables';
import { abilityById } from './catalog';
import { ABILITY_MAX, type AbilityDef, type AbilityHolder } from './types';

export { ABILITY_MAX } from './types';
/** 同じ駒種を購入できる数（クリア報酬でもらったものは数えない） */
export const PIECE_BUY_MAX = 4;
/** 値段の上がり方：同じものを買うたびに、最初の値段にこの割合ずつ足す */
export const PRICE_GROWTH = 0.5;

// ---------------- 付ける判定 ----------------

export interface AttachCheck {
  ok: boolean;
  /** 付けられない理由 */
  reason?: string;
  /** 付けると上書きされて消える、付けているアビリティ（直列の下位） */
  replaces: AbilityDef[];
  /** 付けた後の使用コスト */
  costAfter: number;
}

/** 付けているアビリティ（一覧に無い id は除く） */
export function attachedDefs(h: AbilityHolder): AbilityDef[] {
  return h.abilities.map((id) => abilityById(id)).filter((d): d is AbilityDef => !!d);
}

/** そのアビリティを付けられるか（owned：付けていない手持ちの数） */
export function checkAttach(h: AbilityHolder, def: AbilityDef, owned: number): AttachCheck {
  const attached = attachedDefs(h);
  const replaces = attached.filter((d) => (def.series && d.series?.key === def.series.key && d.series.tier < def.series.tier) || def.supersedes?.includes(d.id));
  const costAfter = holderCost(h) + (def.cost ?? 0) - replaces.reduce((a, d) => a + (d.cost ?? 0), 0);
  const no = (reason: string): AttachCheck => ({ ok: false, reason, replaces, costAfter });
  if (owned <= 0) return no('手持ちがありません');
  if (def.kinds && !def.kinds.includes(h.kind)) return no('この駒種には付けられません');
  if (attached.some((d) => d.name === def.name)) return no('同じアビリティを付けています');
  const higher = def.series && attached.find((d) => d.series?.key === def.series!.key && d.series.tier >= def.series!.tier);
  if (higher) return no(`上位の段階（${higher.name}）を付けています`);
  const over = attached.find((d) => d.supersedes?.includes(def.id));
  if (over) return no(`上書きするもの（${over.name}）を付けています`);
  if (def.requires?.length && !def.requires.some((id) => h.abilities.includes(id))) {
    // この駒種に付けられる前提だけを挙げる
    const names = def.requires.map((id) => abilityById(id)).filter((d) => d && (!d.kinds || d.kinds.includes(h.kind))).map((d) => d!.name);
    return no(`前提のアビリティが要ります（${names.length > 3 ? `${names.slice(0, 3).join('・')} など` : names.join('・')}）`);
  }
  const SLOT = { promo: '成りの修得', awaken: '王位覚醒の修得' } as const;
  const sameSlot = def.slot && attached.find((d) => d.slot === def.slot);
  if (sameSlot) return no(`${SLOT[def.slot!]}は1体に1つまでです（${sameSlot.name}を付けています。修得させ直すには取り外しが要ります）`);
  const clash = attached.find((d) => def.excludes?.includes(d.id) || d.excludes?.includes(def.id));
  if (clash) return no(`共存できないアビリティ（${clash.name}）を付けています`);
  const extra = def.check?.(h, attached);
  if (extra) return no(extra);
  if (h.abilities.length - replaces.length + 1 > ABILITY_MAX) return no(`1体に付けられるのは ${ABILITY_MAX} 個までです`);
  return { ok: true, replaces, costAfter };
}

/** 付ける（判定は済んでいるものとする）。上書きされた下位のアビリティは、何も戻らずに消える */
export function attach(h: { abilities?: string[] }, def: AbilityDef, check: AttachCheck) {
  const gone = new Set(check.replaces.map((d) => d.id));
  h.abilities = [...(h.abilities ?? []).filter((id) => !gone.has(id)), def.id];
}

// ---------------- 戦闘への変換・使用コスト ----------------

const addVecs = (a: Vec[] | undefined, b: Vec[] | undefined): Vec[] | undefined => {
  if (!b?.length) return a;
  const out = [...(a ?? [])];
  for (const v of b) if (!out.some((w) => w[0] === v[0] && w[1] === v[1])) out.push([v[0], v[1]]);
  return out;
};

/** 駒の強化の内容を足し合わせる（数値は足し算、方向は重ねる、成りの修得は後のもの、緩和は大きい方） */
export function mergeMods(a: UnitMods, b: UnitMods): UnitMods {
  const out: UnitMods = { ...a };
  for (const k of ['hp', 'atk', 'speed'] as const) if (b[k]) out[k] = (out[k] ?? 0) + b[k]!;
  for (const k of ['steps', 'slides', 'attacks'] as const) {
    const v = addVecs(out[k], b[k]);
    if (v) out[k] = v;
  }
  if (b.promo) out.promo = b.promo;
  if (b.promoEase !== undefined) out.promoEase = Math.max(out.promoEase ?? 0, b.promoEase);
  if (b.awaken) out.awaken = true;
  for (const k of ['medals', 'honors'] as const) if (b[k]?.length) out[k] = [...new Set([...(out[k] ?? []), ...b[k]!])];
  for (const k of ['longingHeal', 'reviveHp'] as const) if (b[k] !== undefined) out[k] = Math.max(out[k] ?? 0, b[k]!);
  for (const k of ['allyLottery', 'retaliate', 'goodDog'] as const) if (b[k]) out[k] = (out[k] ?? 0) + b[k]!;
  if (b.bomb) out.bomb = { ...(out.bomb ?? {}), ...b.bomb };
  if (b.remains) out.remains = { ...(out.remains ?? {}), ...b.remains };
  if (b.field) out.field = { ...(out.field ?? {}), ...b.field };
  if (b.onPromote) {
    const o = out.onPromote ?? {};
    out.onPromote = {
      ...(o.techniques || b.onPromote.techniques ? { techniques: [...new Set([...(o.techniques ?? []), ...(b.onPromote.techniques ?? [])])] } : {}),
      ...(o.spells || b.onPromote.spells ? { spells: [...new Set([...(o.spells ?? []), ...(b.onPromote.spells ?? [])])] } : {}),
    };
  }
  if (b.rulumMax) out.rulumMax = Math.max(out.rulumMax ?? 0, b.rulumMax);
  if (b.flame) {
    const f = out.flame;
    const n = b.flame;
    out.flame = {
      on: [...new Set([...(f?.on ?? []), ...n.on])],
      ...(f?.orange || n.orange ? { orange: (f?.orange ?? 0) + (n.orange ?? 0) } : {}),
      ...(f?.blue || n.blue ? { blue: (f?.blue ?? 0) + (n.blue ?? 0) } : {}),
      ...(f?.green || n.green ? { green: (f?.green ?? 0) + (n.green ?? 0) } : {}),
      ...(f?.silver || n.silver ? { silver: Math.min(f?.silver ?? Infinity, n.silver ?? Infinity) } : {}),
      ...(f?.gold || n.gold ? { gold: true } : {}),
    };
  }
  if (b.morph) {
    const mo = { ...(out.morph ?? {}) };
    for (const [k, v] of Object.entries(b.morph) as [MorphKey, MorphPart][]) {
      const cur = mo[k];
      mo[k] = cur ? { amount: cur.amount + v.amount, on: [...new Set([...cur.on, ...v.on])] } : { amount: v.amount, on: [...v.on] };
    }
    out.morph = mo;
  }
  if (b.lotteryWeights) {
    const w = { ...(out.lotteryWeights ?? {}) };
    for (const [k, v] of Object.entries(b.lotteryWeights) as [PieceId, number][]) w[k] = (w[k] ?? 1) * v;
    out.lotteryWeights = w;
  }
  return out;
}

/** 常駐駒の、付けているアビリティから決まる強化の内容（出撃のときに戦闘へ渡す） */
export function holderMods(h: AbilityHolder): UnitMods {
  return attachedDefs(h).reduce<UnitMods>((m, d) => mergeMods(m, d.effectFor ? d.effectFor(h) : d.effect), {});
}

/** 常駐駒の使用コスト（駒種のコストに、付けているアビリティの分を足す） */
export function holderCost(h: AbilityHolder): number {
  return pieceCost(h.kind) + attachedDefs(h).reduce((a, d) => a + (d.cost ?? 0), 0);
}

// ---------------- 値段 ----------------

const round5 = (v: number) => Math.max(5, Math.round(v / 5) * 5);

/** 駒の最初の値段（使用コスト×10 PZ） */
export function pieceBasePrice(kind: PieceId): number {
  return pieceCost(kind) * 10;
}

/** 同じ駒種を bought 回買った後の、次の値段 */
export function piecePrice(kind: PieceId, bought: number): number {
  return round5(pieceBasePrice(kind) * (1 + PRICE_GROWTH * bought));
}

/** 同じアビリティを bought 回買った後の、次の値段 */
export function abilityPrice(def: AbilityDef, bought: number): number {
  return round5(def.price * (1 + PRICE_GROWTH * bought));
}
