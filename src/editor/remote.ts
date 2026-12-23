// ストーリーエディターの外とのやりとり：提出（アーティファクトのデータベース）・書き出し（ファイル）。
// 提出したデータは submissions/latest（見出し）と submissions/latest/parts/p0, p1, …（本文を分けたもの）に置く。
// 1つの文書は 256 KiB までなので、本文は文字数で区切って分ける。

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

function use(name: string): Promise<Any | null> {
  const c = (window as Any).claude;
  if (!c || typeof c.use !== 'function') return Promise.resolve(null);
  return Promise.resolve(c.use(name)).catch(() => null);
}

/** 本文を分ける大きさ（文字数。日本語は1文字3バイトなので、1つの文書に収まるよう小さめに） */
const PART_CHARS = 40000;

export interface SubmissionInfo { savedAt: string; length: number; hash: string }

/** 32ビットの FNV-1a（16進8桁） */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** データベースが使えるか（使えなければ null） */
export async function database(): Promise<Any | null> {
  return use('db');
}

/** 提出する。失敗したら理由を書いた Error */
export async function submitStory(text: string): Promise<SubmissionInfo> {
  const db = await database();
  if (!db) throw new Error('このページでは提出が使えません（「書き出し」でファイルにしてください）');
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += PART_CHARS) parts.push(text.slice(i, i + PART_CHARS));
  const info: SubmissionInfo = { savedAt: new Date().toISOString(), length: text.length, hash: hashText(text) };
  try {
    for (let i = 0; i < parts.length; i++) await db.doc(`submissions/latest/parts/p${i}`).set({ i, text: parts[i] });
    await db.doc('submissions/latest').set({ ...info, parts: parts.length });
  } catch (e) {
    const code = (e as Any)?.code;
    throw new Error(code === 'invalid_argument' ? '提出できませんでした（このページに書き込む権限がありません）'
      : code === 'quota_exceeded' ? '提出できませんでした（保存できる量を超えました）'
        : `提出できませんでした（${code ?? String(e)}）`);
  }
  return info;
}

/** 前回の提出（無い・読めなければ null。10秒で諦める） */
export async function lastSubmission(): Promise<SubmissionInfo | null> {
  const db = await database();
  if (!db) return null;
  const read = db.doc('submissions/latest').get().then((s: Any) => (s.exists ? s.data() as SubmissionInfo : null)).catch(() => null);
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 10000));
  return Promise.race([read, timeout]);
}

/** ファイルとして書き出す。ページの書き出しの機能が無ければ、ブラウザのダウンロードを使う */
export async function downloadText(filename: string, text: string): Promise<'saved' | 'declined'> {
  const dl = await use('downloads');
  if (dl) {
    try {
      await dl.save({ filename, data: text });
      return 'saved';
    } catch (e) {
      if ((e as Any)?.code === 'declined') return 'declined';
      throw new Error(`書き出せませんでした（${(e as Any)?.code ?? String(e)}）`);
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'saved';
}
