import type { PieceId, TileColor, Vec } from './pieces';
import type { SpellId } from './abilities';

export type Team = 0 | 1; // 0 = 左, 1 = 右

/**
 * ルール。
 *   standard … 原作準拠。成りは従来どおり、王駒は玉将・キング・ラージャ・エース・一索・菊に盃に限る
 *   rich     … どの駒でも王駒にでき、駒種ごとの「成り」と「王位覚醒」が働く
 */
export type RuleSet = 'standard' | 'rich';

export interface Placement {
  kind: PieceId;
  x: number;
  y: number;
  /** 王駒に指定されているか（各チームにちょうど1体） */
  king?: boolean;
  /** 見た目のパターン番号（ナンバーズの 2〜10 の札など。無ければランダム） */
  look?: number;
  /** 素札の月（1〜12。無ければランダム） */
  month?: number;
  /** ストーリーモードの駒ごとの強化（観戦モードでは使わない） */
  mods?: UnitMods;
}

/**
 * ストーリーモードの駒ごとの強化。
 * hp・atk・speed は割合の上乗せ（0.2 = +20%）。steps・slides・attacks は増えた行動方向（[前方, 横] のローカル座標）。
 * promo は修得した成り（standard＝スタンダードルールの成り、rich＝駒種固有の成り）、promoEase は成り条件の緩和の段階
 * （0＝元のまま、1・2＝成り区域が1列・2列広がる／必要な回数が減る、3＝開始直後に即座に）。awaken は王位覚醒を修得したか
 */
export interface UnitMods {
  hp?: number;
  atk?: number;
  speed?: number;
  steps?: Vec[];
  slides?: Vec[];
  attacks?: Vec[];
  promo?: 'standard' | 'rich';
  promoEase?: number;
  awaken?: boolean;
  /** 【憧れ】でなる駒種を、この中から同じ確率で選ぶ（勲章） */
  medals?: PieceId[];
  /** 【憧れ】でこの駒種になったとき、王位が無くてもその駒種の成りを使える（栄誉） */
  honors?: PieceId[];
  /** 成り先を抽選で決める成りで、駒種ごとの選ばれやすさの倍率（優先抽選。書かれていない駒種は1） */
  lotteryWeights?: Partial<Record<PieceId, number>>;
  /** 変身系：成り・王位覚醒で on の駒種になっている間だけ働く強化（amount は割合） */
  morph?: Partial<Record<MorphKey, MorphPart>>;
  /** 【成り】専用（炎）：on の駒種（【成り】の成り先）になっている間だけ働く */
  flame?: FlameMods;
  /** 【昇格】専用：成り先を抽選で決める成り（【昇格】）の発動時に修得する技・法術 */
  onPromote?: { techniques?: Technique[]; spells?: SpellId[] };
  /** 法力体質：法力の上限（元の上限と比べて大きい方。法力を持つ駒種だけ） */
  rulumMax?: number;
  /** 強がり：【憧れ】で回復する割合・【目覚め】で復活するときのHPの割合（RICH の値の代わり） */
  longingHeal?: number;
  reviveHp?: number;
  /** 抽選優先／味方：【憧れ】で、味方にいる駒種の選ばれやすさを、その駒種の味方1体ごとにこの割合ずつ上げる */
  allyLottery?: number;
  /** 人畜無害：倒れたとき、倒した敵に与えるダメージ */
  retaliate?: number;
  /** 黒のポーン専用：【インナー・ボム】の変化 */
  bomb?: BombMods;
  /** 白のポーン専用：【聖骸】の変化 */
  remains?: RemainsMods;
  /** 本当に良い子：【名犬】の発動以降、法力を持つ味方が法力を得るときに一度に2得る確率 */
  goodDog?: number;
  /** パダーティ専用：【開拓】でなるもの（type）と、その効果の倍率（power） */
  field?: { type?: 'altar' | 'tower'; power?: number };
}

/** touchy＝敵の攻撃でダメージを受けたときに発動し、すぐに爆発する／zombie＝爆発待ちの前に歩き続ける秒数／radius＝範囲／medic＝範囲内の味方を最大HPのこの割合だけ回復する（敵には効かない） */
export interface BombMods {
  touchy?: boolean;
  zombie?: number;
  radius?: number;
  medic?: number;
}

/** mercy＝味方の回復が増え、敵には効かない／wrath＝回復・遅くする代わりに敵に毎秒ダメージ／living＝王位を持っている間、聖骸になる前から範囲効果が働く／gospel＝発動時に使徒を選ぶ */
export interface RemainsMods {
  mercy?: boolean;
  wrath?: boolean;
  living?: boolean;
  gospel?: boolean;
}

/**
 * 炎：orange・green＝突進でない1マス先・2マス先への攻撃のダメージの上乗せ（割合）／blue＝突進の移動距離によるダメージの上乗せ（割合）／
 * silver＝装甲1を得る間隔（秒。累積しない）／gold＝攻撃の代わりに回復を選べる
 */
export interface FlameMods {
  on: PieceId[];
  orange?: number;
  blue?: number;
  green?: number;
  silver?: number;
  gold?: boolean;
}

/** 変身系の強化の種類：hp・atk・speed＝割合の上乗せ／near・far＝1マス先・2マス先への攻撃のダメージと直後の行動ゲージ／stiff＝特殊な移動の硬直が緩む */
export type MorphKey = 'hp' | 'atk' | 'speed' | 'near' | 'far' | 'stiff';
export interface MorphPart {
  amount: number;
  /** 変身先の駒種 */
  on: PieceId[];
}

/** 駒種の動き（steps・slides・extraAttacks は [前方, 横] のローカル座標） */
export interface MoveSet {
  steps: Vec[];
  slides: Vec[];
  extraAttacks: Vec[];
  pawnDouble?: boolean;
}
/** 駒種ごとの動きの差し替え（ストーリーモード用。観戦モードの駒の定義は変えない） */
export type MoveTable = Partial<Record<PieceId, MoveSet>>;

/** 戦闘の設定（観戦モードでは省略） */
export interface BattleOptions {
  /** 成り・王位覚醒は、駒ごとに修得したもの（mods の promo・awaken）だけが働く（ストーリーモード） */
  learnedOnly?: boolean;
  /** 駒種の動きの差し替え（ストーリーモード） */
  moves?: MoveTable;
  /** 【憧れ】の候補の差し替え（ストーリーモード。省略時は LONGING_POOL） */
  longingPool?: readonly PieceId[];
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
  /** 鳴いた回数（麻雀） */
  nakis?: number;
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
  /** 王位覚醒を使った回数と、次に使えるようになる時刻（【鬼神の一撃】【無縫の稲妻】は2回まで） */
  awakenUses?: number;
  awakenReadyAt?: number;
  /** 攻撃・移動を行った回数（【開発】【発見】） */
  deeds?: number;
  /** 持ち数（エース・ナンバーズ）。動き方が持ち数ごとに変わる */
  count?: number;
  /** 見た目のパターン番号（編成で決まっていればそれ。無ければ uid から選ぶ） */
  look?: number;
  /** 麻雀：直近の鳴きの結果（翻の増減と、効果が切れる時刻） */
  naki?: { delta: number; until: number };
  /** 花札：素札の月（1〜12。他の花札の駒は駒種で決まる） */
  month?: number;
  /** 花札：月の強化が切れる時刻 */
  bloomUntil?: number;
  /** 菊に盃：直近の移動の向き（盤上の向きの符号。新しいものが後ろ） */
  recentDirs?: [number, number][];
  /** 持ち数：次に時間経過で成長する時刻（成長の条件が time のとき） */
  growAt?: number;
  /** 持ち数：成長に向けて数えている行動の回数（成長の条件が action・deed のとき） */
  growActs?: number;
  /** 見た目の差し替え（graphics/unique/ の画像のファイル名）。label なら駒種名を添える */
  skin?: { image: string; label: boolean; name?: string };
  /** ゾンビ爆弾：歩き続ける終わりの時刻（この間は数えられず、狙われず、移動だけする） */
  zombieUntil?: number;
  /** パダーティ専用：開拓地の種類（無し＝開拓地）と効果の倍率 */
  fieldType?: 'altar' | 'tower';
  fieldPower?: number;
  /** 狩り専門：この行動で別の列に入った（行動の後に物見櫓の判定をする） */
  enteredColumn?: boolean;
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
    /** 【夜の足音】夜の間、駒が倒れたマスが「暗闇」になる */
    nocturne?: boolean;
    /** 【朝の眼差し】朝の間、盤の外周が「聖域」になる */
    halo?: boolean;
    /** 【フルオート・タレット】タレットを設置できる */
    turret?: boolean;
    /** 【マキヅノ・インパクト】盤の端へ突き当たる移動・2マス以上進んだ【圧倒】で「崩落」が起きる */
    bullfight?: boolean;
    /** 【シークレット・サーカス】突進攻撃で「スナップ」できる */
    snap?: boolean;
    /** 【クリスタル・ハイファイブ】駒のいるマスを中継点にして「跳躍」できる */
    relay?: boolean;
    /** 【スタミナ・デリバリー】味方に「配達」できる */
    delivery?: boolean;
    /** 【マタタビ・アクロバット】移動の始点で「風影」が起きる */
    gust?: boolean;
  };
  /** 【献身】守っている駒（この駒が受けるダメージを代わりに受ける） */
  guarding?: Unit;
  /** 【献身】守ってくれている銀将 */
  guardedBy?: Unit;
  /** 【鏡の使命】の装甲（src は付けた駒） */
  armor?: { count: number; until: number; src: Unit };
  /** 銀の炎：次に装甲を得る時刻 */
  silverAt?: number;
  /** 能力で生み出した駒（実り・羽の民）の生みの親 */
  summoner?: Unit;
  /** 【開発】【発見】で得た技（跳弾・圧倒・壁蹴り・氷雨・砲撃・鎌鼬） */
  technique?: Technique;
  /** ストーリーモードの【昇格】専用で修得した技（technique と違い、技ごとに決まった向きの行動にだけ働く） */
  techniques?: Technique[];
  /** 【手管】この駒を歯車にしている主人（黒のクイーン） */
  master?: Unit;
  /** 【手管】この駒の歯車（主人のみ。倒れた歯車も残る） */
  cogs?: Unit[];
  /** 【人形教典】主人と歯車が回復し続ける（主人のみ） */
  dolled?: boolean;
  /** 【人形教典】成り条件を無視して成りが発動した（【調略】は次に倒した敵で発動する） */
  promoForced?: boolean;
  /** 【お喋り】隣の味方の数で攻撃力と行動ゲージの速さが変わる */
  chatty?: boolean;
  /** 【無縫の稲妻】溜め中：dir の向きに fireAt で放つ */
  channel?: { dir: [number, number]; fireAt: number; freeUntil: number };
  /** 【月光】駒の数で負けているほど攻撃力と行動ゲージの速さが上がる（勝っているほど下がる） */
  lunar?: boolean;
  /** 【陽光】8方向の線上の味方が待機で回復できる。bank は持ち主の回復の端数 */
  sunshine?: { bank: number };
  /** 【フルオート・タレット】次にタレットを設置できるようになる時刻 */
  turretReadyAt?: number;
  /** リッチルールの駒か（基本性能に RICH_STATS を使う） */
  rich?: boolean;
  /** ストーリーモードの強化（成っても引き継ぐ） */
  mods?: UnitMods;
  /** ストーリーモードの駒種の動きの差し替え（今の駒種が表にあれば、その動きで動く） */
  moves?: MoveTable;
  /** 【スタミナ・デリバリー】この時刻まで行動ゲージが速く溜まる */
  hasteUntil?: number;
  /** 【灯篭】攻撃の代わりに回復も選べる */
  canMend?: boolean;
  /** 法力（Rulum）。上限は rulumMax で決まる */
  rulum?: number;
  /** 修得した法術 */
  spells?: SpellId[];
  /** 「喚起」この時刻まで行動ゲージが速く溜まる／遅く溜まる */
  evokeHasteUntil?: number;
  evokeSlowUntil?: number;
  /** 「祝宴」自分の花畑がこれまでに消費された数 */
  bloomSpent?: number;
  /** 「星喰い」を使った回数 */
  cutsUsed?: number;
  /** 実り：残りの回復回数と、次に回復する時刻 */
  fruit?: { left: number; next: number };
  diedAt: number | null;
  stats: UnitStats;
}

/** マスに付く地形効果（駒とは別に持ち、駒と同じマスに重なれる） */
export interface Tile {
  id: number;
  /** vein＝【海峡渡り】の水脈／ember＝「劫火」の残火／flower＝「祝宴」の花畑 */
  kind: 'vein' | 'ember' | 'flower';
  team: Team;
  x: number;
  y: number;
  /** 消える時刻 */
  until: number;
  /** 作った駒（ダメージ・撃破の出どころ） */
  src: Unit;
}

/**
 * 【開発】【発見】で得る技。
 *   ricochet＝跳弾（黒のナイト）／overwhelm＝圧倒（黒のルーク）／wallKick＝壁蹴り（黒のビショップ）
 *   hail＝氷雨（白のナイト）／cannon＝砲撃（白のルーク）／gale＝鎌鼬（白のビショップ）
 */
export type Technique = 'ricochet' | 'overwhelm' | 'wallKick' | 'hail' | 'cannon' | 'gale';

/** cannon＝【砲撃】（動かずに上下左右の最も近い敵を撃つ） */
export type AttackMode = 'step' | 'extra' | 'slide' | 'cannon';

/** 【シークレット・サーカス】スナップからの壁蹴り：折り返した後に進む終点と、そこでの攻撃 */
export interface SnapKick { x: number; y: number; dist: number; target?: Unit; snap?: boolean }

/** 折り返し地点（【壁蹴り】で盤の端に当たったマス） */
export type Via = [number, number];

export type Action =
  | { kind: 'wait' }
  | {
    kind: 'move'; x: number; y: number; dist: number; slide: boolean; via?: Via; relay?: Unit;
    /** ナーガ：1マスずつ連続で動く経路（終点を含む） */
    path?: [number, number][];
    /** デーヴァ：任意の空きマスへの瞬間移動 */
    warp?: boolean;
  }
  | {
    kind: 'attack'; mode: AttackMode; target: Unit; endX: number; endY: number; dist: number; via?: Via;
    /** 【シークレット・サーカス】本来のマスではなく、ずれた位置の敵を攻撃する */
    snap?: boolean;
    /** 【シークレット・サーカス】スナップした敵を壁にして折り返し、(x,y) まで進む（target があればさらに攻撃する） */
    kick?: SnapKick;
  }
  /** 【フルオート・タレット】(x,y) にタレットを設置する */
  | { kind: 'deploy'; x: number; y: number }
  /** 【スタミナ・デリバリー】味方への配達（slide＝突進の要領、cannon＝砲撃の要領） */
  | { kind: 'deliver'; mode: 'slide' | 'cannon'; target: Unit; endX: number; endY: number; dist: number }
  /** 【クリスタル・ハイファイブ】target の上に跳躍して重なる */
  /** 【灯篭】味方の回復（移動・攻撃の代わり） */
  | { kind: 'heal'; target: Unit }
  /**
   * 法術（法力を支払って使う。移動・攻撃の代わり）。dir は向き（盤上の座標で）。
   * 閃手・閃撃は (x,y) へ移動する
   */
  | { kind: 'spell'; spell: SpellId; dir?: [number, number]; x?: number; y?: number; axis?: CutAxis };

/** 「星喰い」縦＝上下の端の行／横＝左右の端の列 */
export type CutAxis = 'v' | 'h';

export type BattleEvent =
  /** chain＝直前の攻撃の着弾に続けて動く（【シークレット・サーカス】の折り返し） */
  | {
    type: 'move'; uid: number; fx: number; fy: number; tx: number; ty: number; time: number; slide: boolean; via?: Via; chain?: boolean;
    path?: [number, number][]; warp?: boolean;
  }
  | {
    type: 'attack'; uid: number; target: number; fx: number; fy: number; ax: number; ay: number; tx: number; ty: number;
    dmg: number; mode: AttackMode; dist: number; time: number; armored?: boolean; guard?: number; via?: Via;
    /** 【圧倒】でダメージが増えた */
    overwhelm?: boolean;
    /** 【シークレット・サーカス】スナップした／直前の攻撃の着弾に続けて動いた */
    snap?: boolean;
    chain?: boolean;
  }
  /** 【マキヅノ・インパクト】崩落：cells に落石 */
  | { type: 'rockfall'; uid: number; cells: [number, number][]; time: number }
  /** 【マタタビ・アクロバット】風影：(fx,fy) から突風が paths を飛ぶ（hit は当たった駒） */
  | { type: 'gust'; uid: number; fx: number; fy: number; paths: { cells: [number, number][]; hit?: number }[]; time: number }
  /** 【スタミナ・デリバリー】配達 */
  | { type: 'deliver'; uid: number; target: number; fx: number; fy: number; ax: number; ay: number; amount: number; mode: 'slide' | 'cannon'; time: number }
  /** 【クリスタル・ハイファイブ】target の上に跳躍した／重なりを解いた */
  | { type: 'relay'; uid: number; target: number; fx: number; fy: number; rx: number; ry: number; tx: number; ty: number; heal?: number; time: number }
  /** 【跳弾】(fx,fy) から (tx,ty) へ跳ねた（target が無ければ外れ） */
  | { type: 'ricochet'; uid: number; fx: number; fy: number; tx: number; ty: number; target?: number; dmg?: number; armored?: boolean; guard?: number; time: number }
  /** 【圧倒】uid が by に押し出された */
  | { type: 'push'; uid: number; by: number; fx: number; fy: number; tx: number; ty: number; time: number }
  /** 【氷雨】【鎌鼬】技の範囲（ダメージは hurt で別に届く） */
  | { type: 'sweep'; uid: number; tech: 'hail' | 'gale'; cells: [number, number][]; time: number }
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
  | { type: 'explode'; uid: number; x: number; y: number; radius: number; time: number; medic?: boolean }
  /** 攻撃以外によるダメージ（爆発など） */
  | { type: 'hurt'; uid: number; target: number; dmg: number; time: number; guard?: number }
  | { type: 'heal'; uid: number; amount: number; time: number }
  /** 【灯篭】【灯の導き】実り：src が target を回復した */
  | { type: 'mend'; uid: number; target: number; amount: number; time: number }
  /** 【献身】uid が target と契約した */
  | { type: 'bond'; uid: number; target: number; time: number }
  /** 【調略】uid が by の陣営に寝返った */
  | { type: 'convert'; uid: number; by: number; time: number }
  /** 持ち数を持つ駒が成長した（count は成長後の持ち数） */
  | { type: 'grow'; uid: number; count: number; time: number }
  /** 【海峡渡り】(x,y) に水脈ができた（id は地形効果の番号） */
  | { type: 'vein'; id: number; x: number; y: number; team: Team; time: number }
  /** 水脈を target が踏んだ */
  | { type: 'veinBurst'; id: number; uid: number; target: number; dmg: number; time: number; guard?: number }
  /** 駒が新しく現れた（実り・羽の民） */
  | { type: 'spawn'; uid: number; by: number; time: number }
  /** 実りが消えた */
  | { type: 'expire'; uid: number; time: number }
  /** 【獅子の先制】 */
  | { type: 'roar'; uid: number; time: number }
  /** 【鬼神の一撃】予告（lines は切り裂く2本の線のマス、held は竦んで動けなくなった敵） */
  | { type: 'onslaughtCharge'; uid: number; lines: [number, number][][]; held: number[]; fireAt: number; time: number }
  /** 【鬼神の一撃】切り裂いた */
  | { type: 'onslaught'; uid: number; lines: [number, number][][]; time: number }
  /** 【手管】uid（主人）が cogs を歯車にした */
  | { type: 'cogs'; uid: number; cogs: number[]; time: number }
  /** 【手管】歯車 uid を失った（主人 master がダメージを受ける） */
  | { type: 'cogLost'; uid: number; master: number; time: number }
  /** 【無縫の稲妻】溜め始め */
  | { type: 'charge'; uid: number; dir: [number, number]; fireAt: number; time: number }
  /** 【無縫の稲妻】放った（cells は稲妻の範囲） */
  | { type: 'lightning'; uid: number; dir: [number, number]; cells: [number, number][]; time: number }
  /** 【夜の足音】暗闇を target が踏んだ（uid は黒のキング） */
  | { type: 'darkness'; uid: number; target: number; x: number; y: number; dmg: number; time: number; armored?: boolean; guard?: number }
  /** 【朝の眼差し】聖域を target が踏んだ（uid は白のキング） */
  | { type: 'sanctuary'; uid: number; target: number; x: number; y: number; amount: number; time: number }
  /** 【陽光】待機した target が回復し、持ち主 uid も self 回復した */
  | { type: 'sunshine'; uid: number; target: number; amount: number; self: number; time: number }
  /**
   * 法術を使った。ダメージは hurt で別に届く。
   *   喚起：allies＝効果を受けた味方、foes＝効果を受けた敵
   *   閃手・閃撃：(fx,fy) から (tx,ty) へ移動し、cells が範囲
   *   祭火・劫火：core が着弾点、cells が飛び火点
   *   操波・操海：streams が波の通り道（hit は当たった敵）
   */
  | {
    type: 'spell'; uid: number; spell: SpellId; cost: number; time: number;
    allies?: number[]; foes?: number[];
    fx?: number; fy?: number; tx?: number; ty?: number;
    core?: [number, number]; cells?: [number, number][];
    streams?: { cells: [number, number][]; hit?: number }[];
    /** 「神眼」盤の端 wrap[0] から反対側の wrap[1] へ瞬間移動した */
    wrap?: [[number, number], [number, number]];
    /** 「祝宴」新しくできた花畑と、消えた前回の花畑（地形効果の番号） */
    flowers?: { id: number; x: number; y: number }[];
    gone?: number[];
    /** 「星喰い」縦か横か */
    axis?: CutAxis;
  }
  /** 花畑を target が踏んだ（uid は花畑を作った駒。heal なら回復、そうでなければダメージ） */
  | { type: 'flowerStep'; id: number; uid: number; target: number; amount: number; heal: boolean; time: number; guard?: number }
  /** 「星喰い」盤の端が消えた。bounds は新しい盤の範囲、moves は強制移動した駒 */
  | {
    type: 'worldCut'; uid: number; axis: CutAxis; time: number;
    bounds: { x0: number; y0: number; x1: number; y1: number };
    moves: { uid: number; fx: number; fy: number; tx: number; ty: number }[];
  }
  /** 「劫火」(x,y) に残火ができた（id は地形効果の番号） */
  | { type: 'ember'; id: number; x: number; y: number; team: Team; time: number }
  /** 残火を target が踏んだ（uid は残火を作った駒） */
  | { type: 'emberBurn'; id: number; uid: number; target: number; dmg: number; time: number; guard?: number }
  /** 法力を得た（amount が 2 なら【開拓】の恩恵） */
  | { type: 'rulum'; uid: number; amount: number; time: number }
  | { type: 'wait'; uid: number; time: number }
  /** 花札：month が回ってきて、uids の駒が月の強化を受けた */
  | { type: 'bloom'; month: number; uids: number[]; time: number }
  /**
   * 麻雀の鳴き。han は鳴いた後の翻、prev は鳴く前の翻、n は採った行・列の同じ色の駒の数、
   * cells はその駒のマス（n が 1 なら自分だけ）
   */
  | { type: 'naki'; uid: number; han: number; prev: number; n: number; color: TileColor; line: 'row' | 'col'; cells: [number, number][]; time: number }
  | { type: 'end'; winner: Team | null; reason: string; time: number };

export interface BattleResult {
  winner: Team | null;
  reason: string;
  time: number;
}
