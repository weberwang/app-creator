/** 仅在 Orca 原生审阅总览中，用户点击待审入口后才可请求本机编辑器。 */
window.openWorkshopOrcaReview = async function openWorkshopOrcaReview(callTool, target, status, isCurrent) {
  const data = await callTool('open_workshop_pending_review', target);
  if (!isCurrent() || data?.opened) return;
  // 自动打开失败时只能展示本机服务签发的回环地址，不接受其他来源。
  if (data?.url) {
    const url = new URL(data.url);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password) {
      const fallback = document.createElement('a');
      fallback.textContent = '打开审阅卡链接';
      fallback.href = url.href;
      fallback.target = '_blank';
      fallback.rel = 'noopener noreferrer';
      status.textContent = '浏览器未自动打开。';
      status.append(' ', fallback);
      return;
    }
  }
  throw new Error(data?.message || '审阅卡暂时无法打开，请刷新后重试。');
};
