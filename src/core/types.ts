import type { PieceId } from './pieces';

export type Team = 0 | 1; // 0 = 左, 1 = 右

/**
 * ルール。
 *   standard … 原作準拠。成りは従来どおり、王駒は玉将・キング・ラージャに限る
 *   rich     … どの駒でも王駒にでき、駒種ごとの「成り」と「王位覚醒」が働く
 */
export type RuleSet = 'standard' | 'rich';

export interface Placement {
  kind: PieceId;
  x: number;
  y: number;
  /** 王駒に指定されているか（各チームにちょうど1体） */
  king?: boolean;
}

export interface TeamSetup {
  pieces: Placement[]; // 王駒を含む
}

export interface UnitStats {
  originalKind: PieceId;
  damageDealt: number;
  damageTaken: number;
  /** 前方以外（側面・後方）にいる敵から受けたダメージ */
  flankDamageTaken: number;
  kills: number;
  actions: number;
  waits: number;
  promotedAt: number | null;
  /** 回復した量（【灯篭】【灯の導き】、自分の実り） */
  healDone: number;
  /** 自分が付けた装甲で防いだダメージ */
  prevented: number;
}

export interface Unit {
  uid: number;
  team: Team;
  kind: PieceId;
  x: number;
  y: number;
  /** 王駒か（駒の種類とは独立した「王位」。成っても引き継ぐ） */
  isKing: boolean;
  hp: number;
  maxHp: number;
  /** 次の行動までの残り秒数 */
  cd: number;
  /** 直近に設定したクールダウンの長さ（ゲージ表示用） */
  cdTotal: number;
  hasMoved: boolean;
  alive: boolean;
  /** 使える「成り」がどの駒種のものか（使い終えたら null） */
  promoKind: PieceId | null;
  /** 王位覚醒を使ったか */
  awakenUsed: boolean;
  /** 見た目の差し替え（piece(rich rule) の画像名）。label なら駒種名を添える */
  skin?: { image: string; label: boolean };
  /** インナー・ボムの爆発待ち：この時刻に爆発して消える */
  bombAt?: number;
  /** これまでの合計移動距離（マス。【龍化】の条件） */
  traveled: number;
  /** 王位覚醒で得た性質（王位を持っている間だけ有効） */
  royal?: {
    /** 【海峡渡り】移動で味方を飛び越えられ、越えたマスに水脈を残す */
    passAllies?: boolean;
    /** 【果樹の宴】移動すると元いたマスに実りが生える */
    fruit?: boolean;
  };
  /** 【献身】の契約（HPの共有） */
  bond?: Bond;
  /** 【鏡の使命】の装甲（src は付けた駒） */
  armor?: { count: number; until: number; src: Unit };
  /** 能力で生み出した駒（実り・羽の民）の生みの親 */
  summoner?: Unit;
  /** 【灯篭】攻撃の代わりに回復も選べる */
  canMend?: boolean;
  /** 実り：残りの回復回数と、次に回復する時刻 */
  fruit?: { left: number; next: number };
  diedAt: number | null;
  stats: UnitStats;
}

/** マスに付く地形効果（駒とは別に持ち、駒と同じマスに重なれる） */
export interface Tile {
  id: number;
  /** vein＝【海峡渡り】の水脈 */
  kind: 'vein';
  team: Team;
  x: number;
  y: number;
  /** 消える時刻 */
  until: number;
  /** 作った駒（ダメージ・撃破の出どころ） */
  src: Unit;
}

/** 【献身】で結ばれた2体が共有するHP */
export interface Bond {
  members: [Unit, Unit];
  hp: number;
  maxHp: number;
  /** 各駒の本来の最大HP（uid → 値） */
  own: Map<number, number>;
}

export type AttackMode = 'step' | 'extra' | 'slide';

export type Action =
  | { kind: 'wait' }
  | { kind: 'move'; x: number; y: number; dist: number; slide: boolean }
  | { kind: 'attack'; mode: AttackMode; target: Unit; endX: number; endY: number; dist: number }
  /** 【灯篭】味方の回復（移動・攻撃の代わり） */
  | { kind: 'heal'; target: Unit };

export type BattleEvent =
  | { type: 'move'; uid: number; fx: number; fy: number; tx: number; ty: number; time: number; slide: boolean }
  | { type: 'attack'; uid: number; target: number; fx: number; fy: number; ax: number; ay: number; tx: number; ty: number; dmg: number; mode: AttackMode; dist: number; time: number; armored?: boolean }
  | { type: 'death'; uid: number; by: number; time: number }
  /** 駒種が変わった（成り・能力による変化）。name は能力名 */
  | { type: 'promote'; uid: number; from: PieceId; to: PieceId; time: number; name?: string }
  /** 能力の発動（名前の表示用） */
  | { type: 'ability'; uid: number; name: string; royal: boolean; text: string; time: number }
  /** 復活（別のマスへ移る） */
  | { type: 'revive'; uid: number; fx: number; fy: number; tx: number; ty: number; time: number }
  /** 王位の譲渡 */
  | { type: 'crown'; uid: number; from: number; time: number }
  /** 爆発（半径はチェビシェフ距離） */
  | { type: 'explode'; uid: number; x: number; y: number; radius: number; time: number }
  /** 攻撃以外によるダメージ（爆発など） */
  | { type: 'hurt'; uid: number; target: number; dmg: number; time: number }
  | { type: 'heal'; uid: number; amount: number; time: number }
  /** 【灯篭】【灯の導き】実り：src が target を回復した */
  | { type: 'mend'; uid: number; target: number; amount: number; time: number }
  /** 【献身】uid が target と契約した */
  | { type: 'bond'; uid: number; target: number; time: number }
  /** 【調略】uid が by の陣営に寝返った */
  | { type: 'convert'; uid: number; by: number; time: number }
  /** 【海峡渡り】(x,y) に水脈ができた（id は地形効果の番号） */
  | { type: 'vein'; id: number; x: number; y: number; team: Team; time: number }
  /** 水脈を target が踏んだ */
  | { type: 'veinBurst'; id: number; uid: number; target: number; dmg: number; time: number }
  /** 駒が新しく現れた（実り・羽の民） */
  | { type: 'spawn'; uid: number; by: number; time: number }
  /** 実りが消えた */
  | { type: 'expire'; uid: number; time: number }
  /** 【獅子の先制】 */
  | { type: 'roar'; uid: number; time: number }
  /** 【鬼神の一撃】 */
  | { type: 'onslaught'; uid: number; time: number }
  | { type: 'wait'; uid: number; time: number }
  | { type: 'end'; winner: Team | null; reason: string; time: number };

export interface BattleResult {
  winner: Team | null;
  reason: string;
  time: number;
}
