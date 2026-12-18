/** 保留可读提示，从常见工具诊断中过滤本地文件路径。 */
function workshopCardDetail(value) {
  return typeof value === 'string' && !/[\\/]/u.test(value)
    && !/[^\s]+\.(?:json|md|txt|png|jpe?g|webp|zip|apk|aab|ipa|p12|jks|keystore|glb)\b/iu.test(value) ? value : '';
}

/** 独立面板也可按需刷新，预览卡额外同步共享客户端的交接读取开关。 */
window.workshopCardActions = (() => {
  let disconnected = false;

  /** 只有宿主确认恢复后才接受下一次激活，不在这里重放任何请求。 */
  function setDisconnected(value) {
    disconnected = value;
    window.workshopCardClient?.setDisconnected(value);
  }

  /** 每次返回前台最多查一次。切换阶段时由面板释放监听，避免旧请求继续访问项目。 */
  function onResume(root, read) {
    let active = false;
    let reading = false;
    let disposed = false;

    /** 标签切回通常同时触发可见性和焦点事件，失焦前只消费一次。 */
    async function resume(event) {
      if (disposed || root.isConnected === false) return dispose();
      if (event.type === 'blur' || document.hidden) {
        active = false;
        return;
      }
      if (active || reading || disconnected || root.closest?.('[hidden]')) return;
      active = reading = true;
      try {
        await read();
      } catch (error) {
        // 读取失败保留现有内容，传输关闭时连后续激活读取也暂停。
        if (!disposed && /transport (?:is )?closed/iu.test(error?.message)) setDisconnected(true);
      } finally {
        reading = false;
      }
    }

    /** 同步注销两个事件源，迟到的事件不能触发新请求。 */
    function dispose() {
      disposed = true;
      window.removeEventListener?.('focus', resume);
      window.removeEventListener?.('blur', resume);
      document.removeEventListener?.('visibilitychange', resume);
    }

    window.addEventListener?.('focus', resume);
    window.addEventListener?.('blur', resume);
    document.addEventListener?.('visibilitychange', resume);
    return dispose;
  }

  return { setDisconnected, onResume };
})();

/** 通过剪贴板交接请求或定位产物，受限宿主使用屏幕外输入框。 */
async function copyWorkshopText(value) {
  if (window.navigator?.clipboard?.writeText) {
    try { await window.navigator.clipboard.writeText(value); return; } catch { /* 尝试页面复制能力。 */ }
  }
  if (typeof document.execCommand !== 'function') throw new Error('剪贴板不可用，请启用剪贴板权限后重试。');
  const input = document.createElement('textarea');
  input.value = value;
  input.readOnly = true;
  input.style.position = 'fixed';
  input.style.left = '-10000px';
  input.setAttribute('aria-hidden', 'true');
  document.body.append(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error('剪贴板不可用，请启用剪贴板权限后重试。');
  } finally {
    input.remove();
  }
}
