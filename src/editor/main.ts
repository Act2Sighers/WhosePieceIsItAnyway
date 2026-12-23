// ストーリーエディターの入口（editor.html）。
import { loadSprites } from '../ui/sprites';
import { StoryEditor } from './editor';

void loadSprites().then(() => {
  new StoryEditor();
});
