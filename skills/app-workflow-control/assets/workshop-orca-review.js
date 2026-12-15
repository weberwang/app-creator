/** 侧栏由宿主完成挂载。本机工坊只在当前已授权的同源页面内打开子卡，不进入另一个浏览器窗口。 */
window.openWorkshopOrcaReview = async function openWorkshopOrcaReview(callTool, target, status, isCurrent, inlineReview) {
  const data = await callTool('open_workshop_pending_review', target);
  if (!isCurrent() || data?.opened) return;
  if (!data?.embedded || !inlineReview || !data.url || !/^[a-f0-9]{64}$/u.test(data.editorSession || '')) {
    throw new Error(data?.message || '审阅卡暂时无法打开，请刷新后重试。');
  }
  // 回环能力仅存在父页闭包，不能通过子卡提交的路径、请求头或 URL 覆盖。
  const url = new URL(data.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.origin !== window.location.origin
    || url.username || url.password || url.search || url.hash || !/^\/[a-f0-9]{64}\/$/u.test(url.pathname)) {
    throw new Error('当前工坊的审阅地址无效，请重新进入。');
  }
  /** 所有工具与回执沿用这张卡的会话，不能重定向到其他地址。 */
  async function localRpc(method, params) {
    const response = await fetch(new URL('rpc', url), { redirect: 'error', method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method, params }) });
    const value = await response.json();
    if (!response.ok) throw new Error(value.message || '审阅请求失败。');
    return value;
  }
  const [frame, { snapshot }] = await Promise.all([fetch(new URL('frame', url), { redirect: 'error' }), localRpc('snapshot', {})]);
  if (!frame.ok || !snapshot) throw new Error('审阅内容读取失败，请重试。');
  const html = await frame.text();
  if (!isCurrent()) return;
  const reconnectKey = snapshot.reviewVersion && JSON.stringify([target.workItemPath, target.reviewId, snapshot.reviewVersion]);
  inlineReview.open({ html, snapshot: { ...snapshot, editorSession: data.editorSession, reconnectKey }, localRpc }, target.reviewId);
  status.textContent = '';
  return true;
};
