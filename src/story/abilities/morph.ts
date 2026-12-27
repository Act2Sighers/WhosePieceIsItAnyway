// 変身系のアビリティ（変身先で働く強化）。成り・王位覚醒で別の駒種に変身したあと、その駒種でいる間だけ働く。
import type { MorphKey } from '../../core/types';
import type { PieceId } from '../../core/pieces';
import { awakenId, promoId } from './learn';
import type { AbilityDef } from './types';

/** 変身系の対象：修得のアビリティ・付けられる駒種・変身先 */
const TARGETS = {
  nari: { label: '【成り（と金・成香・成桂・成銀）】', learns: (['FU', 'KY', 'KE', 'GI'] as PieceId[]).map((k) => [promoId(k, 'std'), k] as const), to: ['TO', 'NY', 'NK', 'NG'] as PieceId[] },
  dragon: { label: '【龍化（龍王・龍馬）】', learns: (['HI', 'KA'] as PieceId[]).map((k) => [promoId(k, 'std'), k] as const), to: ['RY', 'UM'] as PieceId[] },
  sea: { label: '【熟達（海霊）】', learns: [[promoId('KY', 'rich'), 'KY']] as const, to: ['SE'] as PieceId[] },
  mountain: { label: '【熟達（山霊）】', learns: [[promoId('KE', 'rich'), 'KE']] as const, to: ['HS'] as PieceId[] },
  dog: { label: '【名犬】', learns: [[awakenId('CP'), 'CP']] as const, to: ['KL'] as PieceId[] },
  fang: { label: '【牙の寵愛】', learns: [[awakenId('CA'), 'CA']] as const, to: ['SG'] as PieceId[] },
  claw: { label: '【爪の寵愛】', learns: [[awakenId('CG'), 'CG']] as const, to: ['BH'] as PieceId[] },
  nail: { label: '【釘の寵愛】', learns: [[awakenId('CR'), 'CR']] as const, to: ['RD'] as PieceId[] },
  thorn: { label: '【棘の加護】', learns: [[awakenId('CM'), 'CM']] as const, to: ['NA'] as PieceId[] },
  nirvana: { label: '【理への到達】', learns: [[awakenId('CK'), 'CK']] as const, to: ['DV'] as PieceId[] },
} satisfies Record<string, { label: string; learns: readonly (readonly [string, PieceId])[]; to: PieceId[] }>;
type Target = keyof typeof TARGETS;
const ALL = Object.keys(TARGETS) as Target[];

/** 強化の大きさ（仮） */
export const MORPH_AMOUNT: Record<MorphKey, number> = { hp: 0.3, atk: 0.25, speed: 0.15, near: 0.12, far: 0.12, stiff: 0.3 };
export const MORPH_PRICE = { stat: 80, other: 60 };
export const MORPH_COST = 1;

const KINDS: { key: MorphKey; name: string; on: Target[]; text: (a: number) => string }[] = [
  { key: 'hp', name: '耐久上昇', on: ALL, text: (a) => `変身したとき、HPの総量が${pct(a)}増える（残りの割合はそのまま）` },
  { key: 'atk', name: '火力上昇', on: ALL, text: (a) => `変身したとき、攻撃力が${pct(a)}増える` },
  { key: 'speed', name: '速度上昇', on: ALL, text: (a) => `変身したとき、行動速度が${pct(a)}増える` },
  { key: 'near', name: '近距離強化', on: ['nari', 'dragon', 'fang', 'claw', 'thorn'], text: (a) => `変身中、突進でない1マス先への攻撃のダメージが${pct(a)}増え、直後の行動ゲージの溜まりも${pct(a)}早くなる。突進や法術による攻撃には効かない` },
  { key: 'far', name: '遠距離強化', on: ['mountain', 'dog', 'fang', 'claw', 'nirvana'], text: (a) => `変身中、突進でない2マス先への攻撃のダメージが${pct(a)}増え、直後の行動ゲージの溜まりも${pct(a)}早くなる。突進や法術による攻撃には効かない` },
  { key: 'stiff', name: '硬直減少', on: ['dragon', 'sea', 'dog', 'nail', 'thorn', 'nirvana'], text: (a) => `変身中、特殊な移動（突進・連続移動・瞬間移動）で伸びる硬直が${pct(a)}縮む。法術によるものには効かない` },
];
function pct(a: number) {
  return `${Math.round(a * 100)}%`;
}

function build(): AbilityDef[] {
  return KINDS.map((k) => {
    const ts = k.on.map((t) => TARGETS[t]);
    const learns = ts.flatMap((t) => t.learns);
    const kinds = [...new Set(learns.map((l) => l[1]))];
    const amount = MORPH_AMOUNT[k.key];
    return {
      id: `morph.${k.key}`, name: `${k.name}（変身先）`, group: '変身系',
      price: k.on === ALL ? MORPH_PRICE.stat : MORPH_PRICE.other, cost: MORPH_COST,
      kinds, requires: learns.map((l) => l[0]),
      effect: { morph: { [k.key]: { amount, on: ts.flatMap((t) => t.to) } } },
      text: `${k.text(amount)}。対象：${ts.map((t) => t.label).join('')}`,
    } satisfies AbilityDef;
  });
}

export const MORPH_ABILITIES: AbilityDef[] = build();
