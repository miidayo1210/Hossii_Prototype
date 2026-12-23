import { createPracticeRoom } from './practiceRoom';

function memoryStore(): Storage {
  const entries = new Map<string,string>();
  return {
    get length() { return entries.size; },
    key: (i: number) => Array.from(entries.keys())[i] ?? null,
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, String(value)); },
    removeItem: (key: string) => { entries.delete(key); },
  };
}

const getData = (id: string) => document.getElementById(id)!.textContent!;
const images = JSON.parse(getData('images'));
const connect = createPracticeRoom();
const tabs = document.querySelectorAll<HTMLButtonElement>('.choose');
const panels = document.querySelectorAll<HTMLDivElement>('.guest');

function select(i: number) {
  tabs.forEach((tab, j) => {
    tab.setAttribute('aria-pressed', String(i === j));
    panels[j].classList.toggle('current', i === j);
  });
}
tabs.forEach((tab, i) => { tab.onclick = () => select(i); });
document.getElementById('reset')!.onclick = () => {
  if (confirm('ふたりの投稿と入力を消して、最初から始めますか？')) location.reload();
};

// Actual guest screens, each in its own viewport and JS realm. The parent owns
// the room and supplies a request function directly to each blank frame.
panels.forEach((panel, i) => {
  const frame = document.createElement('iframe');
  frame.title = (i + 1) + '人目の参加画面';
  panel.append(frame);
  const win = frame.contentWindow!;
  Object.defineProperties(win, {
    localStorage: { value: memoryStore() }, sessionStorage: { value: memoryStore() },
    BroadcastChannel: { value: undefined },
  });
  win.practiceImages = images;
  win.practiceRequest = connect(String(i));
  const doc = win.document;
  doc.documentElement.lang = 'ja';
  const css = doc.createElement('style');
  css.textContent = getData('guest-css');
  doc.head.append(css);
  const root = doc.createElement('div');
  root.id = 'root';
  root.textContent = 'Hossii を開いています…';
  doc.body.append(root);
  const script = doc.createElement('script');
  script.textContent = getData('guest-js');
  doc.body.append(script);
});
