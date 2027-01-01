import assert from 'node:assert/strict';
import test from 'node:test';
import { previewScriptLinks } from '../../skills/app-workflow-control/scripts/runtime/preview-script-links.mjs';

/** 用内存清单模拟调用方的差异筛选，单独核对未改动使用方也完整上报。 */
function inspect(stack, files, changed = Object.keys(files)) {
  const links = [];
  const missing = [];
  const issues = [];
  previewScriptLinks({
    stack, files: Object.keys(files), changed: new Set(changed),
    /** 未提供文本的条目可被引用，但不可被解析。 */
    read(file) { return files[file]; },
    /** 以首个存在的候选记录使用方，只有本轮涉及的断链才计入缺失。 */
    reference(file, candidates, label) {
      assert.ok(label);
      assert.ok(candidates.every(path => !/(?:^|\/)\.{1,2}(?:\/|$)|^\//u.test(path)));
      const target = candidates.find(path => Object.hasOwn(files, path));
      if (target) links.push([file, target]);
      else if (this.changed.has(file) || candidates.some(path => this.changed.has(path))) missing.push(candidates[0]);
    },
    /** 向用例保留解析错误的来源和修复提示。 */
    issue(file, reason, action) { issues.push({ file, reason, action }); },
  });
  return { links, missing: missing.sort(), issues };
}

test('Node 保留未修改的传递引用，并按删除目标筛选断链', () => {
  const result = inspect('nodejs', {
    'src/main.mts': "import './core.mjs'; require('./old');",
    'src/core.mts': "export * from './lib'; import('./removed.js');",
    'src/lib/index.ts': "export { default } from '../user.service';",
    'src/user.service.ts': 'export default 1',
  }, ['src/removed.ts']);
  assert.deepEqual(result.links, [
    ['src/main.mts', 'src/core.mts'], ['src/core.mts', 'src/lib/index.ts'], ['src/lib/index.ts', 'src/user.service.ts'],
  ]);
  assert.deepEqual(result.missing, ['src/removed.js']);
  assert.deepEqual(result.issues, []);
});

test('Node 静态解析模块与文件 URL，不执行工程代码，忽略生成物、别名、越界与动态值', () => {
  const result = inspect('nodejs', {
    'src/main.ts': [
      "throw new Error('不能执行'); import fs from 'node:fs'; import '@/theme'; import 'pkg';",
      "require.resolve('./startup.cjs'); require('./missing'); import(`./missing-lazy`);",
      "import type { Opt } from './types'; export * from './config.json' with { type: 'json' };",
      "new URL('./schema.json', import.meta.url); new URL('./remote.png', base);",
      "require('./' + name); import(`./dir/${name}`); store.require('./not-an-import');",
      "import '../../outside'; import '../dist/out.js'; // import './comment'",
    ].join('\n'),
    'src/startup.cts': '', 'src/types.d.ts': 'export interface Opt {}', 'src/config.json': '{}',
    'dist/app.js': '!!!', 'node_modules/pkg/index.js': '!!!', 'src/oversize.js': undefined,
  });
  assert.deepEqual(result.missing, ['src/missing', 'src/missing-lazy', 'src/schema.json']);
  assert.deepEqual(result.links.map(row => row[1]).sort(), ['src/config.json', 'src/startup.cts', 'src/types.d.ts']);
  assert.deepEqual(result.issues, []);
});

test('Expo 识别平台入口、图片倍率及带 JSX 的脚本', () => {
  const result = inspect('expo', {
    'app/index.js': "import View from '../src/View'; export default <View icon={require('./icon.png')} />;",
    'src/View/index.native.tsx': "import './theme'; require('../absent.png')",
    'src/View/theme.ios.ts': '', 'app/icon@2x.png': undefined,
  });
  assert.equal(result.links.length, 3);
  assert.deepEqual(result.missing, ['src/absent.png']);
  assert.deepEqual(result.issues, []);
});

test('Taro 标签栏图标以源码目录为准，动态配置及普通业务字段跳过', () => {
  const result = inspect('taro', {
    'src/app.config.ts': `export default defineAppConfig({
      tabBar: { list: [{ iconPath: 'icons/home.png', selectedIconPath: '/icons/active.png' },
        { 'iconPath': choice, selectedIconPath: 'https://example.org/icon.png' }] },
      iconPath: 'unrelated.png'
    })`,
    'src/pages/home.tsx': "const icon = require('../icons/missing.png');",
    'src/icons/home.png': undefined,
  });
  assert.deepEqual(result.links, [['src/app.config.ts', 'src/icons/home.png']]);
  assert.deepEqual(result.missing, ['src/icons/active.png', 'src/icons/missing.png']);
  assert.deepEqual(result.issues, []);
});

test('Phaser 按加载器参数检查 public 图集、音频与独立图片，过滤动态及远端 URL', () => {
  const result = inspect('phaser', {
    'src/game.ts': `
      this.load.atlas('key', '/assets/player.png?v=1', 'assets/player.json');
      this.load.audio('music', ['assets/play.ogg', 'https://example.org/a.wav']);
      this.load.image('key', path); this.load.image('bad', '/assets/absent.png');
      fetch('/api/list.json'); fetch('//example.org/remote.json'); fetch('/graphql');
    `,
    'public/assets/player.png': undefined, 'public/assets/play.ogg': undefined,
  });
  assert.equal(result.links.length, 2);
  assert.deepEqual(result.missing, ['public/assets/absent.png', 'public/assets/player.json']);
  assert.deepEqual(result.issues, []);
});

test('Three.js 区分 public 加载器与脚本相对 URL，跳过普通对象 load 方法', () => {
  const result = inspect('threejs', {
    'src/main.js': `
      new THREE.TextureLoader().load('/assets/sky.jpg');
      gltfLoader.loadAsync('models/ship.glb'); new URL('./map.exr', import.meta.url);
      state.load('draft.json'); loader.load('data:image/png;base64,png'); fetch('/assets/world.json');
    `,
    'src/map.exr': undefined, 'public/assets/sky.jpg': undefined,
  });
  assert.equal(result.links.length, 2);
  assert.deepEqual(result.missing, ['public/assets/world.json', 'public/models/ship.glb']);
  assert.deepEqual(result.issues, []);
});

test('Cocos 支持装饰器，仅提示改动脚本自身解析失败，其他技术栈不扫描', () => {
  const files = {
    'assets/Hero.ts': "import { _decorator } from 'cc'; import './move'; @_decorator.ccclass('Hero') class Hero {}",
    'assets/new.ts': 'export const =', 'assets/old.ts': 'import "', 'library/build.js': '!!',
  };
  const result = inspect('cocos', files, ['assets/new.ts', 'assets/Hero.ts', 'library/build.js']);
  assert.deepEqual(result.missing, ['assets/move']);
  assert.deepEqual(result.issues.map(row => row.file), ['assets/new.ts']);
  assert.match(result.issues[0].reason, /第 1 行/u);
  assert.ok(result.issues[0].action);
  assert.deepEqual(inspect('flutter', files), { links: [], missing: [], issues: [] });
});
