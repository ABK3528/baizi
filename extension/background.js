// 两件事：把引擎注入要用它的 frame；安装或更新后，给已经打开的网页补上按钮脚本
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'st-load' || !sender.tab) return
  // 用 documentId 而不是 frameId：等待期间网页跳转了，不会注入到新页面里
  const target = { tabId: sender.tab.id, documentIds: [sender.documentId] }
  chrome.scripting.executeScript({ target, files: ['engine/dict.js', 'engine/engine.js'], injectImmediately: true })
    .then(() => reply({ ok: true }), error => reply({ ok: false, error: error.message }))
  return true
})

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install' && reason !== 'update') return
  const { matches, js } = chrome.runtime.getManifest().content_scripts[0]
  for (const tab of await chrome.tabs.query({ url: matches })) {
    // 休眠的标签页醒来时会重新加载，脚本自然会有；应用商店之类不让注入的页面忽略
    if (!tab.discarded) chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: js }).catch(() => {})
  }
})
