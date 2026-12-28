/**
 * 在已授权的 Creator 扩展内执行一次属性绑定，或只读复核移动前的凭据。
 * MCP 客户端由单写者注入，编辑器消息只用固定的 AssetDB 与场景接口。
 */
import { isAbsolute, relative } from "node:path";

/** 能力不全或证据矛盾时中断，调用方不得据此改走路径加载。 */
function requireEvidence(ok, message) {
  if (!ok) throw new Error(`Creator 绑定阻塞：${message}`);
}

/** 拒绝父目录与其他挂载点，MCP 的文件系统包装会直接拼接项目路径。 */
function checkUrl(url) {
  requireEvidence(typeof url === "string" && url.startsWith("db://assets/")
    && url.slice("db://assets/".length).split("/").every(part =>
      part && part !== "." && part !== ".." && !/[\\:%?#\0]/.test(part)), `非法资源 URL：${url}`);
}

/** 只接受服务源码已核实的平面参数，写入前预检本次所有读取和保存能力。 */
async function discover(client, target, write) {
  const expected = {
    project_get_project_info: [],
    assetAdvanced_query_asset_db_ready: [],
    project_get_asset_info: ["assetPath"],
    project_query_asset_uuid: ["url"],
    scene_get_current_scene: [],
    component_get_components: ["nodeUuid"],
  };
  if (target.prefab) {
    expected.prefab_load_prefab = ["prefabPath"];
    if (write) expected.prefab_update_prefab = ["prefabPath", "nodeUuid"];
  }
  if (write) expected.scene_save_scene = [];
  const { tools } = await client.listTools();
  for (const [name, keys] of Object.entries(expected)) {
    const matches = tools?.filter(tool => tool.name === name);
    const schema = matches?.[0]?.inputSchema;
    requireEvidence(matches?.length === 1 && schema?.type === "object"
      && keys.every(key => schema.properties?.[key]?.type === "string")
      && (schema.required ?? []).every(key => keys.includes(key)), `tools/list 缺少工具或参数不符：${name}`);
  }

  /** 原服务即使业务失败也可返回成功的 JSON-RPC 包，必须检查内部 success。 */
  return async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    requireEvidence(!result?.isError && result?.content?.length === 1
      && result.content[0].type === "text", `${name} 返回异常`);
    const body = JSON.parse(result.content[0].text);
    requireEvidence(body?.success === true, `${name} 失败：${body?.error ?? "无成功证据"}`);
    return body.data;
  };
}

/** 在每次写入及保存后确认工作项与 MCP 和扩展所在的编辑器完全一致。 */
async function checkContext({ call, editor, target }) {
  const project = await call("project_get_project_info");
  requireEvidence([editor.Project?.path, project?.path].every(path =>
    typeof path === "string" && isAbsolute(path) && relative(target.projectPath, path) === "")
    && project?.uuid && project.uuid === editor.Project.uuid, "项目身份不符");
  const scene = await call("scene_get_current_scene");
  requireEvidence(scene?.uuid === target.sceneUuid, "当前场景已改变");
  return project.uuid;
}

/** 以真实 AssetDB 导入状态为准，MCP 的查询结果仅用于交叉核对磁盘身份。 */
async function resolveAsset({ call, editor }, ref, type) {
  const { url, subUuid } = ref ?? {};
  checkUrl(url);
  const disk = await call("project_get_asset_info", { assetPath: url });
  const identity = await call("project_query_asset_uuid", { url });
  const root = await editor.Message.request("asset-db", "query-asset-info", url);
  requireEvidence(root?.uuid && root.url === url && disk?.path === url && identity?.url === url
    && root.uuid === disk.uuid && root.uuid === identity.uuid && !root.isDirectory
    && root.imported === true && root.invalid === false, `资源未就绪或 UUID 不符：${url}`);
  // 图集可能包含多个同类型子资源。必须唯一命中，绝不猜测子资源后缀或采用第一项。
  const choices = root.type === type && !subUuid ? [root]
    : Object.values(root.subAssets ?? {}).filter(asset => asset.type === type
      && (!subUuid || asset.uuid === subUuid));
  const asset = choices[0];
  requireEvidence(choices.length === 1 && asset?.uuid && asset.imported === true
    && asset.invalid === false, `${url} 中的 ${type} 缺失、未导入或不唯一`);
  return { url, rootUuid: root.uuid, uuid: asset.uuid };
}

/** 读取确切的组件属性，拒绝同类组件歧义、只读属性、未编译脚本和类型不匹配。 */
async function readProperty({ call, target }) {
  const { nodeUuid, componentType, property, assetType, assets } = target;
  const info = await call("component_get_components", { nodeUuid });
  const matches = info?.components?.map((component, index) => ({ component, index }))
    .filter(({ component }) => component.type === componentType);
  requireEvidence(info?.nodeUuid === nodeUuid && matches?.length === 1, `组件缺失或不唯一：${componentType}`);
  const { component, index } = matches[0];
  const dump = component.properties?.[property];
  const array = Array.isArray(assets);
  const element = array ? dump?.elementTypeData ?? dump?.value?.[0] : dump;
  requireEvidence(dump && !dump.readonly && !dump.invalid && !element?.invalid
    && element?.type === assetType && Array.isArray(dump.value) === array
    && (dump.isArray === undefined || dump.isArray === array),
    `组件属性不可用或类型不符：${componentType}.${property}`);
  return { index, element, dump };
}

/** 对照 Creator 的 IProperty 结构写入资源引用，保留原生类型与数组元素描述。 */
async function writeProperty({ editor, target }, { index, element, dump }, refs) {
  const { nodeUuid, property, assets } = target;
  // 服务 1.5.1 的 component_set_component_property 按属性名猜类型且没有资源数组。
  // 只在已授权的扩展内调用正式消息，禁止把资源数组标记成 nodeArray 或 stringArray。
  const value = Array.isArray(assets)
    ? refs.map(({ uuid }) => ({ ...element, value: { uuid } }))
    : { uuid: refs[0].uuid };
  const ok = await editor.Message.request("scene", "set-property", {
    uuid: nodeUuid, path: `__comps__.${index}.${property}`, dump: { ...dump, value },
  });
  requireEvidence(ok === true, "scene/set-property 未成功");
}

/** 同时检查数量、顺序和每一个 UUID，避免把字符串数组或部分写入当成引用。 */
function checkValues(actual, refs, source) {
  requireEvidence(actual.length === refs.length && refs.every(({ uuid }, i) => uuid === actual[i]),
    `${source}引用回读不符，期望 ${JSON.stringify(refs.map(ref => ref.uuid))}，实际 ${JSON.stringify(actual)}`);
}

/** 保存前后分别核实目标属性，避免将失败的内存修改继续写入磁盘。 */
async function verifyProperty(context, refs) {
  const { dump } = await readProperty(context);
  const values = Array.isArray(context.target.assets)
    ? dump.value.map(item => (item?.value ?? item)?.uuid) : [dump.value?.uuid];
  checkValues(values, refs, "场景组件");
  return values;
}

/** 只应用已核实关联的实例根，直接读取 Prefab 文件内容核验对应组件，排除场景覆盖假阳性。 */
async function checkPrefab({ call, editor, target }, identity, refs) {
  const { prefab, nodeUuid, componentType, property, assets } = target;
  const node = await editor.Message.request("scene", "query-node", nodeUuid);
  requireEvidence(node?.uuid?.value === nodeUuid && node.__prefab__?.assetUuid === identity.uuid,
    "无法确认实例根的 Prefab 关联");
  const data = await call("prefab_load_prefab", { prefabPath: prefab.url });
  requireEvidence(data?.uuid === identity.uuid && data.content, "Prefab 文件身份不符");
  const records = JSON.parse(data.content);
  const root = records[records[0]?.data?.__id__];
  const components = root?._components?.map(ref => records[ref.__id__])
    .filter(component => component?.__type__ === componentType);
  const key = prefab.serializedProperty ?? property;
  requireEvidence(records[0]?.__type__ === "cc.Prefab" && root?.__type__ === "cc.Node"
    && components?.length === 1 && Object.hasOwn(components[0], key), "无法唯一定位 Prefab 根组件或序列化字段");
  if (refs) {
    const value = components[0][key];
    requireEvidence(Array.isArray(value) === Array.isArray(assets), "Prefab 属性形状不符");
    checkValues([value].flat().map(item => item?.__uuid__), refs, "Prefab 文件");
  }
}

/** 校验目标及传输能力，复核模式必须绑定原项目、节点、属性、母资源和子资源身份。 */
async function runBinding({ client, editor }, target, { write = false, baseline } = {}) {
  const { projectPath, sceneUuid, nodeUuid, componentType, property, assetType, assets, prefab } = target;
  requireEvidence(typeof editor?.Message?.request === "function" && typeof client?.listTools === "function"
    && typeof client?.callTool === "function", "需要同项目的 Creator 扩展宿主和已初始化 MCP 客户端");
  requireEvidence(typeof projectPath === "string" && isAbsolute(projectPath)
    && [sceneUuid, nodeUuid, componentType, assetType, property].every(value => typeof value === "string" && value.trim())
    && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(property)
    && assets && (!Array.isArray(assets) || assets.length), "绑定目标不完整或属性路径不合法");
  const call = await discover(client, target, write);
  const context = { editor, call, target };
  const projectUuid = await checkContext(context);
  requireEvidence((await call("assetAdvanced_query_asset_db_ready"))?.ready === true
    && await editor.Message.request("asset-db", "query-ready") === true, "AssetDB 未就绪");
  const refs = [];
  for (const ref of [assets].flat()) refs.push(await resolveAsset(context, ref, assetType));
  const owner = prefab ? await resolveAsset(context, prefab, "cc.Prefab") : null;
  const scope = { projectUuid, sceneUuid, nodeUuid, componentType, property, assetType,
    array: Array.isArray(assets), prefabUuid: owner?.uuid ?? null,
    serializedProperty: prefab ? prefab.serializedProperty ?? property : null };
  if (baseline) {
    requireEvidence(Object.entries(scope).every(([key, value]) => baseline?.[key] === value)
      && baseline?.refs?.length === refs.length && refs.every((ref, i) =>
        baseline.refs[i]?.rootUuid === ref.rootUuid && baseline.refs[i]?.uuid === ref.uuid),
      "复核目标或移动前后 UUID 不一致");
  }
  if (write) {
    if (owner) await checkPrefab(context, owner);
    // 保存会提交整个场景，先阻断无关的脏改动。任何写入失败都不自动重放或回滚。
    const current = await readProperty(context);
    requireEvidence(await editor.Message.request("scene", "query-dirty") === false, "场景存在未保存改动");
    await checkContext(context);
    await writeProperty(context, current, refs);
    await verifyProperty(context, refs);
    if (owner) {
      await checkContext(context);
      await call("prefab_update_prefab", { prefabPath: prefab.url, nodeUuid });
      await checkPrefab(context, owner, refs);
    }
    await checkContext(context);
    await call("scene_save_scene");
  }
  await checkContext(context);
  requireEvidence(await editor.Message.request("scene", "query-dirty") === false, "无法确认场景已保存");
  const values = await verifyProperty(context, refs);
  if (owner) await checkPrefab(context, owner, refs);
  return { ...scope, refs, values };
}

/** 执行一个已获授权的属性绑定，返回可序列化的移动前凭据。 */
export function bindCreatorAssets(host, target) {
  return runBinding(host, target, { write: true });
}

/** 为已有静态引用采集移动前凭据，避免迁移准备阶段重写当前属性。 */
export function inspectCreatorAssets(host, target) {
  return runBinding(host, target);
}

/** 仅查询移动后的新 URL 与原消费者，不发起移动、属性写入或保存。 */
export async function verifyCreatorAssets(host, target, baseline) {
  requireEvidence(baseline?.refs?.length, "复核必须提供移动前的绑定凭据");
  return runBinding(host, target, { baseline });
}
