// 炎のアビリティ（スキル強化系）。色ごとに対応する成りが1つずつ決まっている。
// 橙・蒼・翠・銀は【成り】で、と金・成香・成桂・成銀になったあとに働く。金は【灯篭】（金将）の発動中に働く。
import type { FlameMods } from '../../core/types';
import type { PieceId } from '../../core/pieces';
import { RICH } from '../../core/abilities';
import { promoId } from './learn';
import type { AbilityDef } from './types';

/** 【成り】の成り先 */
export const NARI_KINDS: PieceId[] = ['TO', 'NY', 'NK', 'NG'];

/** 大きさ（仮） */
export const FLAME = { orange: 0.2, blue: 0.3, green: 0.2, silver: 8, gold: 0.5 };
export const FLAME_PRICE = 70;
export const FLAME_COST = 1;

const pct = (a: number) => `${Math.round(a * 100)}%`;
const DEFS: { key: Exclude<keyof FlameMods, 'on'>; name: string; from: PieceId; style: 'std' | 'rich'; on: PieceId; skill: string; text: string }[] = [
  { key: 'orange', name: '橙の炎', from: 'FU', style: 'std', on: 'TO', skill: '【成り（と金）】', text: `【成り（と金）】の発動以降、突進でない1マス先への攻撃のダメージが${pct(FLAME.orange)}増える` },
  { key: 'blue', name: '蒼の炎', from: 'KY', style: 'std', on: 'NY', skill: '【成り（成香）】', text: `【成り（成香）】の発動以降、突進の移動距離によるダメージ（移動した1マスごとの上乗せ分）が${pct(FLAME.blue)}増える` },
  { key: 'green', name: '翠の炎', from: 'KE', style: 'std', on: 'NK', skill: '【成り（成桂）】', text: `【成り（成桂）】の発動以降、突進でない2マス先への攻撃のダメージが${pct(FLAME.green)}増える` },
  { key: 'silver', name: '銀の炎', from: 'GI', style: 'std', on: 'NG', skill: '【成り（成銀）】', text: `【成り（成銀）】の発動以降、${FLAME.silver}秒ごとに装甲1を得る（装甲が残っているときは得ない。累積しない）` },
  { key: 'gold', name: '金の炎', from: 'KI', style: 'rich', on: 'KI', skill: '【灯篭】', text: `【灯篭】の発動中、回復行動の回復量が${pct(FLAME.gold)}増える（${RICH.lamplightHeal} → ${Math.round(RICH.lamplightHeal * (1 + FLAME.gold))}）` },
];

export const FLAME_ABILITIES: AbilityDef[] = DEFS.map((d) => ({
  id: `flame.${d.key}`, name: d.name, group: '炎', price: FLAME_PRICE, cost: FLAME_COST,
  kinds: [d.from], requires: [promoId(d.from, d.style)],
  effect: { flame: { on: [d.on], [d.key]: FLAME[d.key] } },
  text: `${d.text}。前提：${d.skill}の修得。`,
}));
