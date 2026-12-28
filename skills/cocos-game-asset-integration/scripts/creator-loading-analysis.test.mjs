import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCreatorLoading } from "./creator-loading-analysis.mjs";

/** 输入模拟项目内存快照，绝不创建、导入或运行示例脚本。 */
function audit(text, files = {}) {
  return analyzeCreatorLoading(Object.entries({ "assets/Main.ts": text, ...files }).map(([path, source]) => ({ path, text: source })));
}

/** 聚焦加载方法、实际路径和导入类型。 */
function summary(result) {
  assert.deepEqual(result.uncertain, []);
  return result.calls.map(({ method, key, type, bundle }) => [method, key, type, bundle].slice(0, bundle === undefined ? 3 : 4));
}

test("静态属性、运行时实例化、伪代码字符串和同名局部对象不能充当加载证据", () => {
  const result = audit(
    "import { _decorator, Component, Prefab, SpriteFrame, instantiate } from 'cc';\n" +
    "class Panel extends Component { @_decorator.property(Prefab) panel!: Prefab;\n" +
    "@_decorator.property([SpriteFrame]) heads: SpriteFrame[] = []; show(id:number) { instantiate(this.panel); return this.heads[id]; } }\n" +
    "/* resources.load('fake') */ const text = \"resources.loadDir('fake')\";\n" +
    "if (false) cc.resources.load('fake'); false && cc.resources.get('fake');\n" +
    "const resources = {load: (name) => name}; resources.load('shadow'); api.resources.load('no');\n" +
    "const m = new Map([['k', 'v']]); m.get('k'); foo.load('a'); throw Error('forbidden');",
  );
  assert.deepEqual(result, { calls: [], importers: [], uncertain: [] });
});

test("引擎别名、解构、数组、模板、目录、缓存与预加载保留子资源尾缀", () => {
  assert.deepEqual(summary(audit(
    "import { resources as R, SpriteFrame as SF } from 'cc'; import * as C from 'cc';\n" +
    "const root = 'skin'; const { load: pick } = R;\n" +
    "pick(`${root}/red/spriteFrame`, SF, callback);\n" +
    "R.loadDir(root, SF); C.resources.get(root + '/green', C.Texture2D);\n" +
    "R.preload(['ui/a', 'ui/b'], C.Prefab); C.resources.preloadDir?.('voices', onDone);\n" +
    "cc.resources['load']('data/index', cc.JsonAsset);",
  )), [
    ["resources.load", "skin/red/spriteFrame", "SpriteFrame"],
    ["resources.loadDir", "skin", "SpriteFrame"],
    ["resources.get", "skin/green", "Texture2D"],
    ["resources.preload", "ui/a", "Prefab"], ["resources.preload", "ui/b", "Prefab"],
    ["resources.preloadDir", "voices", null], ["resources.load", "data/index", "JsonAsset"],
  ]);
});

test("跨文件封装定位到传入键与类型的消费者，独立跟踪多次调用", () => {
  const result = audit(
    "import { pull as read } from './Loader.js'; import { SpriteFrame, Prefab } from 'cc';\n" +
    "read('hero/spriteFrame', SpriteFrame);\nread('enemy', Prefab);",
    {
      "assets/Loader.ts": "import { resources as r } from 'cc'; export const pull = (name, type) => helper('actors/' + name, type);\n" +
        "function helper(path: string, kind: any) { return new Promise(resolve => r.load(path, kind, resolve)); }",
    },
  );
  assert.deepEqual(summary(result), [
    ["resources.load", "actors/hero/spriteFrame", "SpriteFrame"], ["resources.load", "actors/enemy", "Prefab"],
  ]);
  assert.deepEqual(result.calls.map(({ file, line }) => [file, line]), [["assets/Main.ts", 2], ["assets/Main.ts", 3]]);
  assert(result.calls.every((call) => call.via.includes("assets/Loader.ts")));
});

test("按 JSON 配置、枚举、对象、Map 映射和纯函数生成实际加载键", () => {
  const result = audit(
    "import config from './paths.json'; import { resources, SpriteFrame } from 'cc';\n" +
    "enum K { start = 'begin' } const paths = Object.freeze({ [K.start]: 'home', end: 'exit' });\n" +
    "const table = new Map([['a','first'], ['b', 'second']]); const frame = (s: string) => s + '/spriteFrame';\n" +
    "resources.load(frame(config.icons[id].path), SpriteFrame); resources.get(paths[K.start]); resources.preload(table.get('b'));",
    { "assets/paths.json": '{"icons":[{"path":"ui/a"},{"path":"ui/b"}]}' },
  );
  assert.deepEqual(summary(result), [
    ["resources.load", "ui/a/spriteFrame", "SpriteFrame"], ["resources.load", "ui/b/spriteFrame", "SpriteFrame"],
    ["resources.get", "home", null], ["resources.preload", "second", null],
  ]);
});

test("类静态方法、实例 this 封装和 CommonJS 解构可以追踪", () => {
  assert.deepEqual(summary(audit(
    "import Loader from './Loader'; const { resources: r } = require('cc');\n" +
    "class Hud { run(){this.use('hud')} use(key:string){r.get(key)} } Loader.fetch('red');",
    { "assets/Loader.ts": "export default class Loader { static fetch(k:string) { cc.resources.load('skin/' + k, cc.Prefab); } }" },
  )), [["resources.get", "hud", null], ["resources.load", "skin/red", "Prefab"]]);
});

test("Bundle 回调、getBundle、内置 resources 包及其他引擎入口均可区分", () => {
  assert.deepEqual(summary(audit(
    "import { assetManager as m, JsonAsset, Prefab } from 'cc';\n" +
    "m.loadBundle('chapter', (err, pack) => { pack.load('actors/hero', Prefab); pack.preloadDir('voices'); });\n" +
    "const b = m.getBundle('dlc'); b?.loadDir('items', JsonAsset); m.getBundle('resources').load('local');\n" +
    "m.loadAny({path:'raw', bundle:'b', type:Prefab}); m.loadRemote('https://example.invalid/a.png', done);\n" +
    "cc.loader.loadRes('foo', cc.SpriteFrame);",
  )), [
    ["assetManager.loadBundle", "chapter", null, "chapter"], ["bundle.load", "actors/hero", "Prefab", "chapter"],
    ["bundle.preloadDir", "voices", null, "chapter"], ["bundle.loadDir", "items", "JsonAsset", "dlc"],
    ["resources.load", "local", null], ["assetManager.loadAny", "raw", "Prefab", "b"],
    ["assetManager.loadRemote", "https://example.invalid/a.png", null], ["cc.loader.loadRes", "foo", "SpriteFrame"],
  ]);
});

test("解析失败、动态路径、循环常量和未知 Bundle 避免伪造确定值", () => {
  const result = audit(
    "const a=b; const b=a; resources.load(a); resources.load('folder/' + externalId, Prefab);\n" +
    "export function read(pack: AssetManager.Bundle) { pack.load('key'); }",
    { "assets/invalid.ts": "resources.load(" },
  );
  assert.deepEqual(result.uncertain.map((issue) => issue.file), ["assets/invalid.ts"]);
  assert.deepEqual(result.calls.map(({ key, type, bundle }) => [key, type, bundle]), [
    [null, null, undefined], [null, "Prefab", undefined], ["key", null, null],
  ]);
});

test("Node、Python 与 JSON 的统一导入目标被发现，注释、读取源和指定文件不误报", () => {
  const result = audit("", {
    "tools/import.cjs": "const path=require('path'); const base=path.join(__dirname,'..','assets'); const OUTPUT_ROOT=path.join(base, 'resources');",
    "tools/export.py": "# OUTPUT = 'assets/resources'\nfrom pathlib import Path\nOUT_DIR = Path(PROJECT) / 'assets' / 'resources'\n",
    "tools/settings.json": '{"outputDir":"assets/resources/"}',
    "tools/copy.mjs": "import {join} from 'node:path'; copyFileSync(source, join('assets','resources', name))",
    "tools/generate.py": "shutil.copy2(src, os.path.join(project, 'assets', 'resources', filename))",
    "tools/check.py": "'''OUTPUT = 'assets/resources' '''\nprint(\"OUTPUT='assets/resources'\")\nshutil.copy('assets/resources', 'dest')",
    "tools/read.js": "const input = 'assets/resources'; readFile(input); fs.writeFile('assets/resources/one.png', data);",
    "tools/static.ts": "const root = 'assets/resources/season1'; const note = \"const out='assets/resources'\";",
  });
  assert.deepEqual(result.uncertain, []);
  assert.deepEqual(result.importers.map((issue) => issue.file).sort(), [
    "tools/copy.mjs", "tools/export.py", "tools/generate.py", "tools/import.cjs", "tools/settings.json",
  ]);
});

test("配置项迭代、共用 Bundle 回调与动态方法名保留来源", () => {
  const result = audit(
    "const list = [{key:'a'}, {key:'b'}]; for(const item of list) resources.load(item.key);\n" +
    "list.forEach(({key}) => resources.preload(key)); function ready(err, pack){pack.get('hero', Prefab)}\n" +
    "assetManager.loadBundle('one', ready); assetManager.loadBundle('two', ready);\n" +
    "resources[unknownMethod]('fake'); const circular = {...circular}; resources.get(circular.name);",
  );
  assert.deepEqual(result.calls.map((call) => call.bundle ?? call.key), ["a", "b", "a", "b", "one", "two", "one", "two", null]);
  assert.deepEqual(result.uncertain.map((issue) => issue.line), [4]);
});

test("脚本输出根支持 PowerShell 与 Shell 的路径赋值并排除注释", () => {
  const result = audit("", {
    "tools/export.ps1": "$assets = Join-Path $project 'assets'\n$targetRoot = Join-Path $assets 'resources'",
    "tools/import.sh": "OUT_DIR=\"$root/assets/resources\"",
    "tools/docs.ps1": "<#\n$OUT='assets/resources'\n#>\nWrite-Host \"$OUT='assets/resources'\"",
    "tools/check.sh": "# OUT=assets/resources\ncat assets/resources/demo.json",
  });
  assert.deepEqual(result.importers.map((issue) => issue.file), ["tools/export.ps1", "tools/import.sh"]);
});

test("无引用局部函数和无条件中断后的加载不能充当消费者，导出、回调与生命周期保留", () => {
  const result = audit(
    "function fake(){resources.load('fake', Prefab)} const unused=()=>resources.load('unused', Prefab);\n" +
    "obj.fake(); const v={unused:1}; function nested(){ Promise.resolve().then(()=>resources.load('nested')); }\n" +
    "export function api(){ resources.load('api'); return; resources.load('after-return'); }\n" +
    "export const pub=()=>resources.get('pub'); function callback(){resources.load('event')} on('go', callback);\n" +
    "class Entry extends Component { onLoad() {resources.load('start'); throw Error(); resources.get('after-throw')} }\n" +
    "function run(){ helper(); return; function helper(){ resources.get('lifted') } } run();\n" +
    "const aliased=()=>resources.get('alias'); export { aliased as expose };",
  );
  assert.deepEqual(result.uncertain, []);
  assert.deepEqual(result.calls.map((call) => call.key), ["api", "pub", "event", "start", "lifted", "alias"]);
});

test("默认创建特殊根目录单列提示，创建普通目录、子目录和注释不触发", () => {
  const result = audit("", {
    "tools/new.cjs": "const fs=require('fs'); fs.mkdirSync(path.join(root,'assets','resources'),{recursive:true});",
    "tools/new.mjs": "import {mkdir} from 'node:fs/promises'; await mkdir('assets/resources/');",
    "tools/new.py": "os.makedirs('assets/resources', exist_ok=True)\nPath('assets/resources').mkdir(parents=True)",
    "tools/new.sh": "mkdir -p assets/resources",
    "tools/new.ps1": "New-Item -ItemType Directory -Path 'assets/resources' -Force",
    "tools/normal.ts": "fs.mkdirSync('assets/textures'); mkdir('assets/resources/chapter'); // mkdir('assets/resources')",
    "tools/normal.py": "# os.makedirs('assets/resources')\nPath('assets/textures').mkdir()",
  });
  assert.deepEqual(result.uncertain, []);
  assert.deepEqual(result.importers.map((issue) => issue.file).sort(), [
    "tools/new.cjs", "tools/new.mjs", "tools/new.ps1", "tools/new.py", "tools/new.py", "tools/new.sh",
  ]);
  assert(result.importers.every((issue) => issue.kind === "create-root"));
});
