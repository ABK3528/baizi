// 网页里“转化”按钮的样式，放进 shadow DOM。蓝底白字，深浅色网页都一样，蓝色和 ui/star.css 一致。
globalThis.StarTextBubbleCSS = `
:host { all: initial; }
.bubble {
  display: flex;
  box-sizing: border-box;
  width: max-content;
  max-width: min(320px, calc(100vw - 16px));
  overflow: hidden;
  border: 1px solid #ffffff;
  border-radius: 5px;
  background: #0a4bb3;
  box-shadow: 0 0 0 1px rgb(10 40 95 / 0.35), 0 3px 10px rgb(10 30 70 / 0.3);
  color: #ffffff;
  font: 600 14px/28px "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
  user-select: none;
  -webkit-user-select: none;
}
button {
  display: block;
  margin: 0;
  padding: 0 14px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
button:hover { background: #083c91; }
button:active { background: #062f73; }
button:focus-visible { outline: 2px solid #ffffff; outline-offset: -4px; }
button + button { border-left: 1px solid rgb(255 255 255 / 0.45); }
.tip { padding: 0 12px; }
@media print { .bubble { display: none; } }
/* 只给读屏软件听 */
.say {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
`;
