const { RULES, GROUPS, DEFAULTS, transform } = globalThis.StarText;
// 要让十种规则单独打开时都看得出变化，所以有数字和英文
const SAMPLE = '周末和朋友去爬山，走了3个小时，腿都酸了。山上风景很好看，回家吃了一碗牛肉面，service也不错。';
const SEED = 7;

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

/* ---------- 设置 ---------- */

let state = await read();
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

const sample = el('p', { class: 'st-sample' });
const note = el('p', { class: 'st-note', role: 'status' });

const piece = ({ src, out, rule }) => rule ? el('mark', { title: `原字：${src}` }, out) : out;

function residualText(words) {
  if (!words.length) return '程序搜不到原词。';
  const more = words.length > 6 ? `等 ${words.length} 个` : '';
  return `程序还能搜到：${words.slice(0, 6).join('、')}${more}`;
}

let shown;

function render() {
  const key = state.rules.join();
  power.setAttribute('aria-checked', state.enabled);
  for (const g of groups) g.power.setAttribute('aria-checked', g.chosen().length > 0);
  for (const r of rules) r.node.setAttribute('aria-pressed', state.rules.includes(r.id));

  if (key !== shown) {
    shown = key;
    if (key) {
      const { segments, stats } = transform(SAMPLE, { rules: state.rules, seed: SEED });
      sample.replaceChildren(...segments.map(piece));
      note.textContent = residualText(stats.residual);
    } else {
      sample.textContent = '至少打开一种。';
      note.textContent = '';
    }
  }
  if (failed) {
    note.textContent = '刚才的改动没存上，请过一会儿再点。';
    shown = undefined;
  }
}

render();
document.body.append(
  el('header', { class: 'st-plate' },
    el('div', { class: 'st-head' }, el('h1', { class: 'st-name' }, '白字'), power),
    sample,
    el('p', { class: 'st-source' }, `原文：${SAMPLE}`),
    note),
  ...groups.map(g => g.node),
);

chrome.storage.sync.onChanged.addListener(pull);
