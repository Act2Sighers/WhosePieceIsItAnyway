// 歩兵・黒のポーン・白のポーン・パダーティ専用のアビリティ（王位覚醒・成りの強化と、倒れたときの効果）。
import { RICH } from '../../core/abilities';
import type { PieceId } from '../../core/pieces';
import { awakenId, promoId } from './learn';
import { ABILITY_MAX, type AbilityDef } from './types';

/** 大きさ（仮） */
export const PAWN = {
  /** 強がり：【憧れ】の回復・【目覚め】の復活のHP */
  braveHeal: 0.6,
  braveRevive: 1,
  /** 抽選優先／味方：味方1体ごとの選ばれやすさの上乗せ */
  allyLottery: 0.5,
  /** 人畜無害：ダメージ＝base＋perFree×（付けられる残りの数） */
  harmlessBase: 3,
  harmlessPerFree: 2,
  /** ゾンビ爆弾：歩き続ける秒数 */
  zombie: 4.8,
  /** 大爆発：範囲（3 なら 7×7） */
  bigRadius: 3,
  /** 緊急投薬：味方の回復（最大HPに対する割合） */
  medic: 0.5,
  /** 本当に良い子：法力を一度に2得る確率 */
  goodDog: 0.3,
  /** 地下室増築：開拓地・祭壇・物見櫓の効果の倍率 */
  basement: 1.5,
};
export const PAWN_PRICE = 70;
export const PAWN_COST = 1;

const ids = {
  brave: 'pawn.FU.brave', ally: 'pawn.FU.allyLottery', harmless: 'pawn.FU.harmless',
  touchy: 'pawn.BP.touchy', zombie: 'pawn.BP.zombie', big: 'pawn.BP.big', medic: 'pawn.BP.medic',
  mercy: 'pawn.WP.mercy', wrath: 'pawn.WP.wrath', living: 'pawn.WP.living', gospel: 'pawn.WP.gospel',
  goodDog: 'pawn.CP.goodDog', altar: 'pawn.CP.altar', tower: 'pawn.CP.tower', basement: 'pawn.CP.basement',
};

/** 人畜無害のダメージ（付けているアビリティが少ないほど大きい） */
export function harmlessDamage(count: number): number {
  return PAWN.harmlessBase + PAWN.harmlessPerFree * Math.max(0, ABILITY_MAX - count);
}

const def = (d: Omit<AbilityDef, 'price' | 'cost' | 'kinds'> & { kind: PieceId; price?: number; cost?: number }): AbilityDef => {
  const { kind, ...rest } = d;
  return { price: PAWN_PRICE, cost: PAWN_COST, kinds: [kind], ...rest };
};
const pct = (a: number) => `${Math.round(a * 100)}%`;

export const PAWN_ABILITIES: AbilityDef[] = [
  // ---- 歩兵 ----
  def({
    id: ids.brave, name: '強がり', group: '歩兵専用', kind: 'FU', requires: [promoId('FU', 'rich'), awakenId('FU')],
    effect: { longingHeal: PAWN.braveHeal, reviveHp: PAWN.braveRevive },
    text: `【憧れ】の発動時、HPを最大HPの${pct(PAWN.braveHeal)}回復する（本来は${pct(RICH.longingHeal)}）。【目覚め】の発動時、最大HPの${pct(PAWN.braveRevive)}で復活する（本来は${pct(RICH.reviveHp)}）。前提：【憧れ】か【目覚め】の修得。`,
  }),
  def({
    id: ids.ally, name: '抽選優先／味方', group: '歩兵専用', kind: 'FU', requires: [promoId('FU', 'rich')],
    effect: { allyLottery: PAWN.allyLottery },
    text: `【憧れ】の発動時、味方の陣営にいる駒種になる確率が少し上がる（その駒種の味方1体ごとに、選ばれやすさ+${pct(PAWN.allyLottery)}。同じ駒種が複数いれば重なる）。勲章を付けているときは勲章が優先。`,
  }),
  def({
    id: ids.harmless, name: '人畜無害', group: '歩兵専用', kind: 'FU', cost: 0, price: 40,
    effect: { retaliate: harmlessDamage(1) },
    effectFor: (h) => ({ retaliate: harmlessDamage(h.abilities.length) }),
    text: `自身が倒れたとき、倒した敵に僅かにダメージを与える。付けているアビリティが少ないほど大きい（${harmlessDamage(1)}〜${harmlessDamage(ABILITY_MAX)}。付けているアビリティ1つごとに${PAWN.harmlessPerFree}減る）。`,
  }),
  // ---- 黒のポーン ----
  def({
    id: ids.touchy, name: '一触即発', group: '黒のポーン専用', kind: 'BP', requires: [awakenId('BP')],
    effect: { bomb: { touchy: true } },
    text: '【インナー・ボム】の条件が「攻撃によってダメージを受けたとき」になる（倒れたときも発動する）。発動すると、爆発待ちになった直後に爆発する。',
  }),
  def({
    id: ids.zombie, name: 'ゾンビ爆弾', group: '黒のポーン専用', kind: 'BP', requires: [awakenId('BP')],
    effect: { bomb: { zombie: PAWN.zombie } },
    text: `【インナー・ボム】の発動時、${PAWN.zombie}秒の間、近くの敵に近づくように歩き続け、その後で爆発待ちになる。歩いている間は生き残りの駒の数に入らず、狙われない。`,
  }),
  def({
    id: ids.big, name: '大爆発', group: '黒のポーン専用', kind: 'BP', requires: [awakenId('BP')],
    effect: { bomb: { radius: PAWN.bigRadius } },
    text: `【インナー・ボム】の範囲が周囲${PAWN.bigRadius * 2 + 1}×${PAWN.bigRadius * 2 + 1}マスになる（本来は${RICH.bombRadius * 2 + 1}×${RICH.bombRadius * 2 + 1}）。`,
  }),
  def({
    id: ids.medic, name: '緊急投薬', group: '黒のポーン専用', kind: 'BP', requires: [awakenId('BP')],
    effect: { bomb: { medic: PAWN.medic } },
    text: `【インナー・ボム】が、範囲内の敵にダメージを与える代わりに、範囲内の味方のHPを最大HPの${pct(PAWN.medic)}回復するようになる。ゾンビ爆弾と一緒なら、歩いている間は近くの味方に近づく。`,
  }),
  // ---- 白のポーン ----
  def({
    id: ids.mercy, name: '救いの偶像', group: '白のポーン専用', kind: 'WP', requires: [awakenId('WP')], excludes: [ids.wrath],
    effect: { remains: { mercy: true } },
    text: `「聖骸」の範囲内の味方の回復が毎秒${RICH.mercyHeal}になる（本来は${RICH.remainsHeal}）。範囲内の敵は遅くならない。怒りの偶像とは共存できない。`,
  }),
  def({
    id: ids.wrath, name: '怒りの偶像', group: '白のポーン専用', kind: 'WP', requires: [awakenId('WP')], excludes: [ids.mercy],
    effect: { remains: { wrath: true } },
    text: `「聖骸」の本来の効果（味方の回復・敵を遅くする）の代わりに、範囲内の敵に毎秒${RICH.wrathDamage}ダメージを与える。救いの偶像とは共存できない。`,
  }),
  def({
    id: ids.living, name: '生き仏', group: '白のポーン専用', kind: 'WP', requires: [awakenId('WP')],
    effect: { remains: { living: true } },
    text: '王位を持っている間、「聖骸」の範囲効果が、聖骸になる前から自身を中心に働く（範囲は自身と一緒に動く）。救いの偶像・怒りの偶像の変化も同じく働く。',
  }),
  def({
    id: ids.gospel, name: '福音', group: '白のポーン専用', kind: 'WP', requires: [awakenId('WP')],
    effect: { remains: { gospel: true } },
    text: `【聖骸】の発動時、自身以外で最も価値の高い味方1体を「使徒」にする（【インナー・ボム】で王位を譲る相手と同じ選び方）。使徒はHP・攻撃力・行動速度が${pct(RICH.apostleBoost)}上がり、最大HPの${pct(RICH.apostleHeal)}回復する。`,
  }),
  // ---- パダーティ ----
  def({
    id: ids.goodDog, name: '本当に良い子（ReallyGoodBoy）', group: 'パダーティ専用', kind: 'CP', requires: [awakenId('CP')],
    effect: { goodDog: PAWN.goodDog },
    text: `【名犬】の発動以降（カウレヤカでいる間）、法力を持つ味方は、法力を得るときに${pct(PAWN.goodDog)}の確率で一度に2得る。開拓地の同じ効果と重なる。`,
  }),
  def({
    id: ids.altar, name: '捧げたがり', group: 'パダーティ専用', kind: 'CP', requires: [promoId('CP', 'rich')], excludes: [ids.tower],
    effect: { field: { type: 'altar' } },
    text: `【開拓】で「開拓地」の代わりに「祭壇」になる。祭壇があると、味方が敵の駒を倒すたびに、味方全員のHPが祭壇1つにつき${RICH.altarHeal}回復する。祭壇は開拓地の効果を持たない。狩り専門とは共存できない。`,
  }),
  def({
    id: ids.tower, name: '狩り専門', group: 'パダーティ専用', kind: 'CP', requires: [promoId('CP', 'rich')], excludes: [ids.altar],
    effect: { field: { type: 'tower' } },
    text: `【開拓】で「開拓地」の代わりに「物見櫓」になる。敵の駒は、物見櫓と同じ列（上下方向）に入るたびに${RICH.towerDamage}ダメージを受ける（同じ列に複数あっても増えない）。物見櫓は開拓地の効果を持たない。捧げたがりとは共存できない。`,
  }),
  def({
    id: ids.basement, name: '地下室増築', group: 'パダーティ専用', kind: 'CP', requires: [promoId('CP', 'rich')],
    effect: { field: { power: PAWN.basement } },
    text: `【開拓】で自身がなった開拓地・祭壇・物見櫓の効果が${PAWN.basement}倍になる。`,
  }),
];
