// 生成 extension/icons/*.png：蓝底白字的门牌。要用本机的苹方（macOS 自带）和 Chrome。
// 用法：node tools/make-icons.mjs
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const OUT = fileURLToPath(new URL('../extension/icons/', import.meta.url));
const PLATE = '#0a4bb3';

// inset、line：门牌里那圈白线离边多远、多粗。小尺寸放不下就不画
const ICONS = [
  { size: 16, radius: 3 },
  { size: 32, radius: 6, font: 25 },
  { size: 48, radius: 9, inset: 3, line: 1.5, font: 31 },
  // Chrome 商店要求 128 的图四周各留 16px 透明，图形本身 96
  { size: 128, pad: 16, radius: 17, inset: 6, line: 3, font: 62 },
];

// 16px 时字体笔画会糊，按像素手工摆
const PIXELS = `
.....#.....
....#......
.#########.
.#.......#.
.#.......#.
.#.......#.
.#########.
.#.......#.
.#.......#.
.#.......#.
.#########.`.trim().split('\n');

const pixelGlyph = () => {
  const path = PIXELS.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return `<svg width="11" height="11" shape-rendering="crispEdges"><path fill="#fff" d="${path}"/></svg>`;
};

const html = ({ size: full, pad = 0, radius, inset, line, font }, size = full - pad * 2) => `<!doctype html><meta charset="utf-8"><style>
  body { margin: ${pad}px; }
  div { position: relative; width: ${size}px; height: ${size}px; border-radius: ${radius}px; background: ${PLATE}; }
  i { position: absolute; inset: ${inset}px; border: ${line}px solid #fff; border-radius: ${radius - inset}px; }
  b { position: absolute; inset: 0; color: #fff; font: 600 ${font}px/${size}px "PingFang SC"; text-align: center; }
  svg { position: absolute; left: 3px; top: 2px; }
</style><div>${inset ? '<i></i>' : ''}${font ? '<b>白</b>' : pixelGlyph()}</div>`;

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const icon of ICONS) {
  await page.setViewportSize({ width: icon.size, height: icon.size });
  await page.setContent(html(icon));
  await page.screenshot({ path: `${OUT}${icon.size}.png`, omitBackground: true });
}
await browser.close();
