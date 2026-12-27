// アビリティ（アビリティ・ピース、AP）：常駐駒1体に付ける永続強化。
// 購入すると所有物になり、付け外しの窓口で常駐駒に付ける。付けた後は基本的に外せない。
// 中身の構想は docs/story-abilities.md。
import type { PieceId } from '../../core/pieces';
import type { UnitMods } from '../../core/types';

/** 付けるかどうかを判定するときに見る、常駐駒の姿 */
export interface AbilityHolder {
  kind: PieceId;
  /** 付けているアビリティの id（付けた順） */
  abilities: readonly string[];
}

export interface AbilityDef {
  /** 全体で重ならない id（セーブデータが指す） */
  id: string;
  /** 表示名。1体の駒に同じ名前のアビリティは1つまで */
  name: string;
  /** 分類（店に並べるときのまとまり。店のデータから分類ごとに並べられる） */
  group: string;
  /** 直列（Ⅰ・Ⅱ・Ⅲ）。同じ key のうち tier が大きいほど上位で、付けると下位のものを上書きする */
  series?: { key: string; tier: number };
  /** 最初の値段（PZ）。買うたびに上がる */
  price: number;
  /** 付けたときに上がる、その駒の使用コスト（省略は 0） */
  cost?: number;
  /** 付けられる駒種（省略で全て） */
  kinds?: readonly PieceId[];
  /** 前提：このうちどれか1つを付けていること（アビリティ id） */
  requires?: readonly string[];
  /** 付けると上書きして消す、付けているアビリティの id（直列のほかに。例：「攻撃だけ」を「移動と攻撃」で） */
  supersedes?: readonly string[];
  /** そのほかの付けられる条件。付けられないなら理由を返す（attached は付けているアビリティ） */
  check?: (holder: AbilityHolder, attached: readonly AbilityDef[]) => string | null;
  /** 戦闘での効果（駒の強化の内容に足す） */
  effect: UnitMods;
  /** 説明文 */
  text: string;
  /** 同時に持てる数の上限（付けているものを含む。省略で上限なし） */
  maxOwned?: number;
}
