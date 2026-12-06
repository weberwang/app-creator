/** 保留可读提示，从常见工具诊断中过滤本地文件路径。 */
function workshopCardDetail(value) {
  return typeof value === 'string' && !/[\\/]/u.test(value)
    && !/[^\s]+\.(?:json|md|txt|png|jpe?g|webp|zip|apk|aab|ipa|p12|jks|keystore|glb)\b/iu.test(value) ? value : '';
}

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
