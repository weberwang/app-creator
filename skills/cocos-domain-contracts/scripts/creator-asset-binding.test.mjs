import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { bindCreatorAssets, inspectCreatorAssets, verifyCreatorAssets } from "./creator-asset-binding.mjs";

/** 对应 cocos-mcp-server 1.5.1 的本次工具子集，测试不启动或连接任何服务。 */
const parameters = {
  project_get_project_info: [], scene_get_current_scene: [], scene_save_scene: [],
  assetAdvanced_query_asset_db_ready: [], project_get_asset_info: ["assetPath"],
  project_query_asset_uuid: ["url"], component_get_components: ["nodeUuid"],
  prefab_load_prefab: ["prefabPath"], prefab_update_prefab: ["prefabPath", "nodeUuid"],
};

/** 构造可独立改变磁盘身份、AssetDB、场景及 Prefab 持久化结果的隔离宿主。 */
function fixture(assetType = "cc.SpriteFrame", array = false) {
  const tools = Object.entries(parameters).map(([name, required]) => ({
    name, inputSchema: { type: "object", required,
      properties: Object.fromEntries(required.map(key => [key, { type: "string" }])) },
  }));
  const project = { path: resolve("virtual-creator-project"), uuid: "project-1" };
  const url = "db://assets/textures/ui/home.png";
  const second = "db://assets/textures/ui/away.png";
  const prefab = "db://assets/prefabs/panel.prefab";
  const target = {
    projectPath: project.path, sceneUuid: "scene", nodeUuid: "root", componentType: "Hud",
    property: "icons", assetType, assets: array ? [{ url }, { url: second }] : { url },
  };
  const ready = { imported: true, invalid: false };
  const database = new Map();
  for (const [path, uuid] of [[url, "one"], [second, "two"]]) {
    database.set(path, { ...ready, url: path, uuid, type: "cc.ImageAsset",
      subAssets: { preview: { ...ready, type: "cc.SpriteFrame", uuid: uuid + "@custom" } } });
  }
  database.set(prefab, { ...ready, url: prefab, uuid: "panel", type: "cc.Prefab" });
  const element = { type: assetType, value: null };
  const state = {
    tools, database, project, target, url, second, prefab, writes: [],
    dump: array ? { isArray: true, elementTypeData: element, value: [] } : element,
    saved: null, dirty: false, scene: "scene", owner: "panel", ready: true,
  };
  const client = {
    /** 返回实际可见的工具和参数。 */
    async listTools() { return { tools }; },
    /** 模拟 MCP 的双层成功语义，Prefab 与场景内存分开保存。 */
    async callTool({ name, arguments: args }) {
      const path = args.assetPath ?? args.url;
      let data;
      if (name === "project_get_project_info") data = project;
      else if (name === "scene_get_current_scene") data = { uuid: state.scene };
      else if (name === "assetAdvanced_query_asset_db_ready") data = { ready: true };
      else if (name === "project_query_asset_uuid") data = { url: path, uuid: state.diskUuid ?? database.get(path)?.uuid };
      else if (name === "project_get_asset_info") data = { path, uuid: database.get(path)?.uuid };
      else if (name === "component_get_components") {
        const component = { type: "Hud", properties: { icons: state.dump } };
        data = { nodeUuid: args.nodeUuid, components: [{ type: "cc.UITransform" }, component] };
        if (state.duplicate) data.components.push(component);
      } else if (name === "prefab_load_prefab") {
        assert.equal(args.prefabPath, prefab);
        data = { uuid: "panel", content: JSON.stringify([
          { __type__: "cc.Prefab", data: { __id__: 1 } },
          { __type__: "cc.Node", _components: [{ __id__: 2 }] },
          { __type__: "Hud", _icons: state.saved },
        ]) };
      } else if (name === "prefab_update_prefab") {
        assert.deepEqual(args, { prefabPath: prefab, nodeUuid: "root" });
        state.writes.push(name);
        if (!state.ignoreApply) state.saved = { __uuid__: state.dump.value.uuid };
      } else if (name === "scene_save_scene") {
        state.writes.push(name);
        state.dirty = false;
        if (state.afterSave) state.afterSave();
      } else assert.fail(name);
      const body = name === state.failedTool ? { success: false, error: "拒绝执行" } : { success: true, data };
      return { content: [{ type: "text", text: JSON.stringify(body) }] };
    },
  };
  const editor = {
    Project: { ...project },
    Message: {
      /** 接受固定的编辑器消息集，保留有序的写入轨迹。 */
      async request(channel, message, arg) {
        const key = channel + "/" + message;
        if (key === "asset-db/query-ready") return state.ready;
        if (key === "asset-db/query-asset-info") return database.get(arg);
        if (key === "scene/query-dirty") return state.dirty;
        if (key === "scene/query-node") return { uuid: { value: arg }, __prefab__: { assetUuid: state.owner } };
        if (key === "scene/set-property") {
          state.writes.push(key);
          assert.equal(arg.uuid, "root");
          assert.equal(arg.path, "__comps__.1.icons");
          state.dirty = true;
          if (!state.ignoreWrite) state.dump = arg.dump;
          return true;
        }
        assert.fail(key);
      },
    },
  };
  return Object.assign(state, { host: { client, editor } });
}

test("以 AssetDB 中唯一 SpriteFrame 子资源写入单属性，保存后回读", async () => {
  const f = fixture();
  const result = await bindCreatorAssets(f.host, f.target);
  assert.deepEqual(result.values, ["one@custom"]);
  assert.deepEqual(f.writes, ["scene/set-property", "scene_save_scene"]);
  assert.deepEqual(f.dump, { type: "cc.SpriteFrame", value: { uuid: "one@custom" } });
});

test("Prefab、AudioClip 和 JsonAsset 直接绑定主资源，保留属性原类型", async () => {
  for (const [type, file] of [["cc.Prefab", "popup.prefab"], ["cc.AudioClip", "tap.wav"], ["cc.JsonAsset", "rules.json"]]) {
    const f = fixture(type);
    const url = "db://assets/config/" + file;
    f.database.set(url, { url, uuid: "main", imported: true, invalid: false, type });
    f.target.assets = { url };
    await bindCreatorAssets(f.host, f.target);
    assert.deepEqual(f.dump, { type, value: { uuid: "main" } });
    assert.ok(!f.writes.includes("prefab_update_prefab"));
  }
});

test("空数组按元素类型写入，支持图集显式选帧并逐项检查顺序", async () => {
  const f = fixture("cc.SpriteFrame", true);
  const { subAssets } = f.database.get(f.url);
  subAssets.alt = { ...subAssets.preview, uuid: "one@alt" };
  await assert.rejects(bindCreatorAssets(f.host, f.target), /不唯一/);
  assert.deepEqual(f.writes, []);
  f.target.assets[0].subUuid = "one@alt";
  const result = await bindCreatorAssets(f.host, f.target);
  assert.deepEqual(f.dump.value, ["one@alt", "two@custom"].map(uuid => ({
    type: "cc.SpriteFrame", value: { uuid },
  })));
  f.dump.value.reverse();
  await assert.rejects(verifyCreatorAssets(f.host, f.target, result), /回读不符/);
});

test("移动后只读复核原项目、消费者和母子 UUID，缺基线不触发写入", async () => {
  const f = fixture();
  f.dump.value = { uuid: "one@custom" };
  f.tools.splice(2, 1);
  const before = await inspectCreatorAssets(f.host, f.target);
  const url = "db://assets/ui/menu.png";
  const moved = { ...f.database.get(f.url), url };
  f.database.delete(f.url);
  f.database.set(url, moved);
  f.target.assets = { url };
  assert.deepEqual((await verifyCreatorAssets(f.host, f.target, before)).values, before.values);
  await assert.rejects(verifyCreatorAssets(f.host, f.target, null), /移动前/);
  await assert.rejects(verifyCreatorAssets(f.host, f.target, { ...before, property: "other" }), /复核目标/);
  moved.subAssets.preview.uuid = "one@replaced";
  await assert.rejects(verifyCreatorAssets(f.host, f.target, before), /UUID 不一致/);
  moved.subAssets.preview.uuid = "one@custom";
  moved.uuid = "replaced";
  await assert.rejects(verifyCreatorAssets(f.host, f.target, before), /UUID 不一致/);
  assert.deepEqual(f.writes, []);
});

test("更新关联的 Prefab 根组件后核对实际文件，拒绝只在场景生效的引用", async () => {
  const f = fixture();
  f.target.prefab = { url: f.prefab, serializedProperty: "_icons" };
  f.owner = "other";
  await assert.rejects(bindCreatorAssets(f.host, f.target), /Prefab 关联/);
  assert.deepEqual(f.writes, []);
  f.owner = "panel";
  await bindCreatorAssets(f.host, f.target);
  assert.deepEqual(f.writes, ["scene/set-property", "prefab_update_prefab", "scene_save_scene"]);
  f.ignoreApply = true;
  f.target.assets = { url: f.second };
  await assert.rejects(bindCreatorAssets(f.host, f.target), /Prefab 文件引用回读不符/);
  assert.equal(f.writes.at(-1), "prefab_update_prefab");
});

test("缺宿主、工具、参数、对应项目、有效资源或唯一属性时提前阻塞", async () => {
  for (const [change, message] of [
    [f => { delete f.host.editor; }, /扩展宿主/],
    [f => { f.tools.splice(2, 1); }, /scene_save_scene/],
    [f => { f.tools[4].inputSchema.properties.assetPath.type = "number"; }, /参数不符/],
    [f => { f.project.path = resolve("other"); }, /项目身份/],
    [f => { f.host.editor.Project.uuid = "other"; }, /项目身份/],
    [f => { f.scene = "other"; }, /当前场景/],
    [f => { f.ready = false; }, /AssetDB/],
    [f => { f.diskUuid = "other"; }, /UUID 不符/],
    [f => { f.database.get(f.url).invalid = true; }, /未就绪/],
    [f => { f.database.get(f.url).subAssets.preview.imported = false; }, /未导入/],
    [f => { f.target.assets.url = "db://assets/../outside.png"; }, /非法资源/],
    [f => { f.dirty = true; }, /未保存/],
    [f => { f.dump.type = "cc.Node"; }, /类型不符/],
    [f => { f.duplicate = true; }, /组件缺失或不唯一/],
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(bindCreatorAssets(f.host, f.target), message);
    assert.deepEqual(f.writes, []);
  }
});

test("写入无效、业务失败、保存后场景切换或值丢失都不能报成功", async () => {
  const f = fixture();
  f.ignoreWrite = true;
  await assert.rejects(bindCreatorAssets(f.host, f.target), /回读不符/);
  assert.deepEqual(f.writes, ["scene/set-property"]);
  const failure = fixture();
  failure.failedTool = "scene_save_scene";
  await assert.rejects(bindCreatorAssets(failure.host, failure.target), /拒绝执行/);
  const switched = fixture();
  switched.afterSave = () => { switched.scene = "other"; };
  await assert.rejects(bindCreatorAssets(switched.host, switched.target), /当前场景/);
  const lost = fixture();
  lost.afterSave = () => { lost.dump.value = null; };
  await assert.rejects(bindCreatorAssets(lost.host, lost.target), /回读不符/);
});
