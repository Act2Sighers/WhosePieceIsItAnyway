// ゲームに組み込まれたストーリーデータ（src/story/data/story.json。ストーリーエディターで作ったものを取り込む）。
import raw from './data/story.json';
import { parseStory, type StoryData } from './data';

/** 組み込みのストーリーデータ（読み込むたびに新しい複製を返す） */
export function builtinStory(): StoryData {
  return parseStory(structuredClone(raw));
}
