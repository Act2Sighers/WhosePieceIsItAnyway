// 成り・王位覚醒の修得のアビリティ（駒種と1対1）。
// 対象は将棋・黒チェス・白チェス・チャトランガの4流派の駒（docs/story-abilities.md の「成りの呼び分け」）。
import { awakeningOf } from '../../core/abilities';
import type { PieceId } from '../../core/pieces';
import type { AbilityDef } from './types';

/** 成りの呼び分け（ability 名に使う）。std はスタンダードの成り、rich は駒種固有の成り */
export const PROMO_NAMES: Partial<Record<PieceId, { std?: string; rich?: string }>> = {
  FU: { std: '【成り（と金）】', rich: '【憧れ】' },
  KY: { std: '【成り（成香）】', rich: '【熟達（海霊）】' },
  KE: { std: '【成り（成桂）】', rich: '【熟達（山霊）】' },
  GI: { std: '【成り（成銀）】', rich: '【献身】' },
  KI: { rich: '【灯篭】' },
  HI: { std: '【龍化（龍王）】' },
  KA: { std: '【龍化（龍馬）】' },
  OU: { rich: '【調略】' },
  BP: { rich: '【昇格（黒）】' },
  BN: { rich: '【開発（跳弾）】' },
  BR: { rich: '【開発（圧倒）】' },
  BB: { rich: '【開発（壁蹴り）】' },
  BQ: { rich: '【手管】' },
  BK: { rich: '【月光】' },
  WP: { rich: '【昇格（白）】' },
  WN: { rich: '【発見（氷雨）】' },
  WR: { rich: '【発見（砲撃）】' },
  WB: { rich: '【発見（鎌鼬）】' },
  WQ: { rich: '【お喋り】' },
  WK: { rich: '【陽光】' },
  CP: { std: '【昇格（兵）】', rich: '【開拓】' },
  CA: { rich: '【神託（閃手）】' },
  CG: { rich: '【神託（祭火）】' },
  CR: { rich: '【神託（操波）】' },
  CM: { rich: '【天啓（祝福）】' },
  CK: { rich: '【天啓（神眼）】' },
};

/** 成りの修得のアビリティの id */
export const promoId = (kind: PieceId, style: 'std' | 'rich') => `learn.promo.${kind}.${style}`;
/** 王位覚醒の修得のアビリティの id */
export const awakenId = (kind: PieceId) => `learn.awaken.${kind}`;

export const LEARN_PRICE = 60;
export const LEARN_COST = 1;

/** 1体が修得できる成りは1つ（スタンダードの成りと駒種固有の成りは、どちらか一方） */
const onePromo = (_h: unknown, attached: readonly AbilityDef[]) => {
  const other = attached.find((d) => d.effect.promo);
  return other ? `別の成り（${other.name}）を修得しています` : null;
};

function build(): AbilityDef[] {
  const out: AbilityDef[] = [];
  for (const [k, n] of Object.entries(PROMO_NAMES) as [PieceId, { std?: string; rich?: string }][]) {
    for (const style of ['std', 'rich'] as const) {
      const name = n[style];
      if (!name) continue;
      out.push({
        id: promoId(k, style), name: `修得：${name}`, group: '成りの修得', price: LEARN_PRICE, cost: LEARN_COST, kinds: [k],
        // 黒・白のポーンの昇格はスタンダードとリッチで同じ内容。駒種固有の成りとして修得する
        effect: { promo: style === 'std' ? 'standard' : 'rich' },
        check: onePromo,
        text: `${name}を修得する（1体が修得できる成りは1つ）。`,
      });
    }
    const aw = awakeningOf('rich', k);
    if (aw) {
      out.push({
        id: awakenId(k), name: `修得：【${aw.name}】`, group: '王位覚醒の修得', price: LEARN_PRICE, cost: LEARN_COST, kinds: [k],
        effect: { awaken: true },
        text: `王位覚醒【${aw.name}】を修得する。王位を持って戦うときだけ働く。`,
      });
    }
  }
  return out;
}

export const LEARN_ABILITIES: AbilityDef[] = build();
