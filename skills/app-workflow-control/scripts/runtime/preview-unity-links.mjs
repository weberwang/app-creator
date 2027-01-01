/** 只取元数据头部的资源身份，不将导入器里引用的其他 GUID 当成本资源。 */
export function unityGuid(header) {
  return /^guid:[ \t]*([a-f0-9]{32})[ \t]*\r?$/im.exec(header)?.[1]?.toLowerCase();
}

/** 沿 Unity 的序列化引用核对资源移动、GUID 变化和冲突。外部包未出现在本地清单时不能推断为资源丢失。 */
export function previewUnityLinks(ctx, before) {
  const current = new Map();
  const removed = new Map();
  for (const path of ctx.changed) {
    if (path.endsWith('.meta') && before[path]?.[7]) removed.set(before[path][7], path);
  }
  for (const path of ctx.files) {
    if (!path.endsWith('.meta') || !/^(?:Assets|Packages)\//.test(path)) continue;
    const header = ctx.changed.has(path) || !before[path]?.[7] ? ctx.read(path) : undefined;
    const guid = header === undefined && !ctx.changed.has(path) ? before[path]?.[7] : unityGuid(header ?? '');
    if (!guid) {
      if (ctx.changed.has(path) && header !== undefined) {
        ctx.issue(path, '元数据中没有有效的 Unity GUID', '核对导入结果，保留已有标识与序列化绑定');
      }
      continue;
    }
    const previous = current.get(guid);
    if (previous && (ctx.changed.has(path) || ctx.changed.has(previous))) {
      ctx.issue(path, '与 ' + previous + ' 使用相同的 Unity GUID', '核对资源复制和移动结果，避免序列化引用指向错误对象');
    }
    current.set(guid, path);
    removed.delete(guid);
  }
  for (const source of ctx.files) {
    if (!/^(?:Assets|Packages|ProjectSettings)\/.*\.(?:unity|prefab|asset|mat|anim|controller|overrideController|playable|spriteatlas)$/i.test(source)) continue;
    const content = ctx.read(source);
    if (!content) continue;
    for (const match of content.matchAll(/\bguid:[ \t]*([a-f0-9]{32})\b/gi)) {
      const guid = match[1].toLowerCase();
      const meta = current.get(guid);
      if (meta) {
        // GUID 不变的移动仍要通知使用方复验。资源本体和元数据分别参与反查。
        ctx.reference(source, [meta], 'Unity 元数据');
        ctx.reference(source, [meta.slice(0, -5)], 'Unity 资源');
      } else if (removed.has(guid)) {
        ctx.dependency(source, removed.get(guid));
        ctx.issue(source, '仍引用已失效的 Unity GUID，对应原文件 ' + removed.get(guid),
          '核对原 .meta、迁移目标和场景绑定，复验引用该资源的预制体与场景');
      }
    }
  }
}
