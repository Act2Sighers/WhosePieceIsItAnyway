// エディターの画面部品を作る小さな道具。

export type Kid = Node | string | null | undefined | false;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'text') e.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value') (e as HTMLInputElement).value = String(v);
    else if (k === 'checked') (e as HTMLInputElement).checked = !!v;
    else if (k === 'disabled') (e as HTMLButtonElement).disabled = !!v;
    else if (k === 'selected') (e as HTMLOptionElement).selected = !!v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}
/** 中身を入れ替える（null などは飛ばす） */
export const fill = (box: Element, kids: Kid[]) => box.replaceChildren(...kids.filter((k): k is Node | string => k !== null && k !== undefined && k !== false));
export const button = (label: string, onclick: () => void, cls?: string, disabled = false) =>
  el('button', { type: 'button', class: cls, text: label, onclick, disabled });
export const field = (label: string, ...control: Kid[]) => el('label', { class: 'ed-field' }, el('span', { class: 'ed-label', text: label }), ...control);
