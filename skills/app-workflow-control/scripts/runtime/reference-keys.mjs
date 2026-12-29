/** 将短业务标识编码为可逆、无路径分隔符的元组。仅用于定位，不读取文件内容。 */
export function recordKey(...parts) {
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

/** 含长中文路径的业务编号可能超过单个文件名上限。分段保存完整标识，不截断导致不同项目误用同一份记录。 */
export function recordPath(key) {
  return key.match(/.{1,150}/g).join('/');
}

/** 在同一审阅槽内区分重置、提交及重新签发，不能凭文件内容推断用户已确认。 */
export function decisionKey(slot) {
  return recordKey(slot.generation, slot.decision, slot.decisionRef?.path, slot.revision, slot.resetStage);
}
