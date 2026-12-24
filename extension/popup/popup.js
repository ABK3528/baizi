const { RULES, GROUPS, DEFAULTS, transform } = globalThis.StarText;
// 要让十种规则单独打开时都看得出变化，所以有数字和英文
const SAMPLE = '周末和朋友去爬山，走了3个小时，腿都酸了。山上风景很好看，回家吃了一碗牛肉面，service也不错。';
const SEED = 7;
const MAX_LENGTH = 50000;

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

const ordered = ids => RULES.map(r => r.id).filter(id => ids.includes(id));

const clean = saved => ({
  rules: ordered(Array.isArray(saved?.rules) ? saved.rules : DEFAULTS.rules),
  enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : DEFAULTS.enabled,
  // 每组关掉前勾着哪几种，再打开时照旧
  last: saved?.last ?? {},
});

const read = () => chrome.storage.sync.get('settings').then(r => clean(r.settings), () => clean());

// 点到外面弹窗就会关，写了一半的字先放在浏览器内存里，再打开时还在。
// session 存储不写硬盘、不同步，退出 Chrome 就没了，网页里的脚本也读不到。
const readDraft = () => chrome.storage.session.get('draft').then(({ draft }) => ({
  text: typeof draft?.text === 'string' ? draft.text : '',
  seed: Number.isFinite(draft?.seed) ? draft.seed : SEED,
}), () => ({ text: '', seed: SEED }));

/* ---------- 设置 ---------- */

let [state, draft] = await Promise.all([read(), readDraft()]);
let writing = 0;
let failed = false;

function change(patch) {
  state = { ...state, ...patch };
  render();
  writing++;
  chrome.storage.sync.set({ settings: state })
    .then(() => { failed = false; }, () => { failed = true; })
    .finally(() => { writing--; pull(); });
}

// 自己写入也会触发 onChanged。连续点击时，迟到的旧值会盖掉新状态，
// 所以写入期间一律不理，全部写完再以存储里的为准。
async function pull() {
  if (writing) return;
  const saved = await read();
  if (writing) return;
  state = saved;
  render();
}

/* ---------- 界面 ---------- */

const button = (cls, onclick, props, ...children) => {
  const node = el('button', { type: 'button', class: cls, ...props }, ...children);
  node.addEventListener('click', onclick);
  return node;
};

const power = button('st-switch', () => change({ enabled: !state.enabled }), { role: 'switch' }, '选中文字时显示按钮');

const rules = RULES.map(({ id, name, glyph, desc, sample }) => {
  const toggle = () => change({
    rules: ordered(state.rules.includes(id) ? state.rules.filter(r => r !== id) : [...state.rules, id]),
  });
  return {
    id,
    node: button('st-rule', toggle, { title: `${desc.replace(/。?$/, '。')}例：${sample.from}→${sample.to}` },
      el('span', { class: 'st-rule-name' }, name),
      el('span', { 'aria-hidden': 'true' }, glyph)),
  };
});

const groups = GROUPS.map(({ id, name, rules: all, start }) => {
  const chosen = () => state.rules.filter(r => all.includes(r));
  const toggle = () => {
    const now = chosen();
    if (now.length) return change({ rules: state.rules.filter(r => !all.includes(r)), last: { ...state.last, [id]: now } });
    const before = all.filter(r => state.last[id]?.includes(r));
    change({ rules: ordered([...state.rules, ...(before.length ? before : start)]) });
  };
  const power = button('st-switch', toggle, { role: 'switch' }, name);
  const cells = rules.filter(r => all.includes(r.id)).map(r => r.node);
  return { chosen, power, node: el('div', { class: 'st-group', role: 'group', 'aria-label': name }, power, el('div', { class: 'st-rules' }, ...cells)) };
});

/* ---------- 试写 ---------- */

const input = el('textarea', { class: 'st-input', 'aria-label': '试写', placeholder: '输入或粘贴文字，下面马上变样', spellcheck: 'false' });
input.value = draft.text;

function write(patch) {
  draft = { ...draft, ...patch };
  render();
  const saved = draft.text ? chrome.storage.session.set({ draft }) : chrome.storage.session.remove('draft');
  saved.catch(() => {});
}

// 用输入法拼字时，框里先是一串字母，等选好字再转
input.addEventListener('input', e => { if (!e.isComposing) write({ text: input.value }); });
input.addEventListener('compositionend', () => write({ text: input.value }));

const clear = button('st-clear', () => {
  input.value = '';
  write({ text: '', seed: SEED });
  input.focus();
}, { 'aria-label': '清空', title: '清空' }, '×');

const mine = () => draft.text.trim() !== '';
const convert = seed => transform(mine() ? draft.text : SAMPLE, { rules: state.rules, seed });

const again = button('st-act', () => {
  const now = convert(draft.seed).text;
  for (let seed = draft.seed + 1; seed <= draft.seed + 30; seed++) {
    if (convert(seed).text !== now) return write({ seed });
  }
  note.textContent = '没有别的写法了。';
}, {}, '换一版');

let copied;
const copy = button('st-act st-act-main', async () => {
  const done = await navigator.clipboard.writeText(sample.textContent).then(() => '已复制', () => '没复制上');
  copy.textContent = done;
  clearTimeout(copied);
  copied = setTimeout(() => { copy.textContent = '复制'; }, 1500);
}, { 'aria-live': 'polite' }, '复制');

const sample = el('p', { class: 'st-sample', tabindex: '0', 'aria-label': '转化后' });
const note = el('p', { class: 'st-note', role: 'status' });

const piece = ({ src, out, rule }) => rule ? el('mark', { title: `原字：${src}` }, out) : out;

function residualText(words) {
  if (!words.length) return '程序搜不到原词。';
  const more = words.length > 6 ? `等 ${words.length} 个` : '';
  return `程序还能搜到：${words.slice(0, 6).join('、')}${more}`;
}

function showMessage(text) {
  sample.textContent = text;
  note.textContent = '';
  again.disabled = copy.disabled = true;
}

function showResult() {
  if (!state.rules.length) return showMessage('至少打开一种写法。');
  if (draft.text.length > MAX_LENGTH) return showMessage('太长了，分几段来。');
  const { segments, stats } = convert(draft.seed);
  const changed = segments.some(s => s.rule);
  sample.replaceChildren(...segments.map(piece));
  note.textContent = !mine() ? '这是例句，写上你自己的字试试。'
    : changed ? residualText(stats.residual)
    : '没有能改的字，多开几种写法试试。';
  again.disabled = !changed;
  copy.disabled = !changed || !mine();
}

let shown;

function render() {
  power.setAttribute('aria-checked', state.enabled);
  for (const g of groups) g.power.setAttribute('aria-checked', g.chosen().length > 0);
  for (const r of rules) r.node.setAttribute('aria-pressed', state.rules.includes(r.id));
  clear.hidden = !draft.text;

  const key = JSON.stringify([state.rules, draft]);
  if (key !== shown) {
    shown = key;
    clearTimeout(copied);
    copy.textContent = '复制';
    showResult();
  }
  if (failed) {
    note.textContent = '刚才的改动没存上，请过一会儿再点。';
    shown = undefined;
  }
  note.title = note.textContent;
}

render();
document.body.append(
  el('header', { class: 'st-plate' },
    el('div', { class: 'st-head' }, el('h1', { class: 'st-name' }, '白字'), power),
    el('div', { class: 'st-try' }, input, clear),
    sample,
    el('div', { class: 'st-foot' }, note, again, copy)),
  ...groups.map(g => g.node),
);
// 打开就能写，接着上次的末尾
input.focus();
input.setSelectionRange(input.value.length, input.value.length);

chrome.storage.sync.onChanged.addListener(pull);
