import assert from 'node:assert/strict';
import test from 'node:test';
import { previewNativeLinks } from '../../skills/app-workflow-control/scripts/runtime/preview-native-links.mjs';

/** 记录交给公共层的每条引用，分别核对命中、缺失和应当跳过的输入。 */
function scan(stack, contents, changed = Object.keys(contents)) {
  const files = Object.keys(contents);
  const hits = [], missing = [], issues = [];
  previewNativeLinks({
    stack, files, changed: new Set(changed), read: path => contents[path],
    /** 保留调用来源，确保未修改的使用方也能被反查。 */
    reference(source, candidates, label) {
      assert.ok(label);
      const hit = candidates.find(path => path.endsWith('/') ? files.some(file => file.startsWith(path)) : files.includes(path));
      if (hit) hits.push([source, hit]);
      else missing.push([source, candidates[0]]);
    },
    /** 解析错误应只归属被编辑的清单。 */
    issue(path, reason, action) {
      assert.ok(reason && action);
      issues.push(path);
    },
  });
  return { hits, missing, issues };
}

test('Flutter 按所属包定位清单目录、字体、本包导入和 Dart 资源', () => {
  const spec = 'app/pubspec.yaml', source = 'app/lib/views/home.dart';
  const result = scan('flutter', {
    [spec]: `name: shop
flutter:
  assets:
    - assets/images/
    - path: assets/intro.json
    - packages/ui/logo.png
    # - assets/old.png
  fonts:
    - family: Body
      fonts:
        - asset: assets/body.ttf`,
    [source]: `import 'package:shop/model.dart';
      import 'package:flutter/widgets.dart';
      export '../old.dart' show Shop;
      part 'home.g.dart';
      // import '../unused.dart';
      Image.asset('assets/images/icon.png', fit: BoxFit.cover);
      rootBundle.loadString("assets/list.json");
      AssetImage('assets/icon.png', package: 'external');
      Image.asset('assets/$name.png');
      Image.asset('assets/' + name);
      /* Image.asset('assets/dead.png'); */
      final example = "Image.asset('assets/example.png')";`,
    'app/assets/images/icon.png': undefined,
    'app/lib/model.dart': '',
  });
  assert.deepEqual(result.hits, [[spec, 'app/assets/images/'], [source, 'app/lib/model.dart'], [source, 'app/assets/images/icon.png']]);
  assert.deepEqual(result.missing, [[spec, 'app/assets/intro.json'], [spec, 'app/assets/body.ttf'], [source, 'app/lib/old.dart'], [source, 'app/assets/list.json']]);
  assert.deepEqual(result.issues, []);
});

test('ESP32 解析显式源文件、嵌入资源和相对头文件，跳过搜索路径、注释与变量', () => {
  const build = 'main/CMakeLists.txt', source = 'main/app.cpp';
  const result = scan('esp32', {
    [build]: `idf_component_register(SRCS "app.cpp" sensors.c "\${SRC}/dynamic.c"
      # "unused.cpp"
      EMBED_FILES "../assets/splash screen.bin" EMBED_TXTFILES settings.json
      INCLUDE_DIRS "." REQUIRES wifi)
      #[[add_executable(bogus test.cpp)]]
      target_add_binary_data(\${COMPONENT_LIB} ../assets/manual.txt TEXT)
      target_sources(app PRIVATE generated/wrapper.c ../src/startup.S)`,
    [source]: `#include "../include/app.h"
      #include "driver/i2c.h"
      #include "gone.h"
      #include <stdio.h>
      # include "./missing.hpp"
      // #include "./old.hpp"
      /*
      #include "../dead.h"
      */`,
    'assets/splash screen.bin': undefined,
    'include/app.h': '',
  }, ['main/gone.h']);
  assert.deepEqual(result.hits, [[build, source], [build, 'assets/splash screen.bin'], [source, 'include/app.h']]);
  assert.deepEqual(result.missing, [[build, 'main/sensors.c'], [build, 'main/settings.json'], [build, 'assets/manual.txt'],
    [build, 'src/startup.S'], [source, 'main/gone.h'], [source, 'main/missing.hpp']]);
});

test('Roblox 核对 Rojo 文件和目录、Luau 相对模块及同映射内的脚本层级', () => {
  const project = 'places/default.project.json', source = 'src/game/main.server.luau';
  const result = scan('roblox', {
    [project]: JSON.stringify({ tree: {
      Shared: { $path: '../src/game/', $properties: { value: { $path: 'ignored' } } },
      Map: { $path: 'map.rbxmx' }, Missing: { $path: '../src/removed' }, Optional: { $path: { optional: 'extra' } },
    } }),
    [source]: `local ui = require("./ui")
      local old = require('../old')
      local config = require(script.Parent.Config)
      local gone = require(script.Parent.Gone)
      local other = require(script.Parent.Parent.Outside)
      local dynamic = require("./" .. module)
      local example = [[require("./unused")]]
      -- require("./comment")
      --[=[ require(script.Parent.Comment) ]=]
      require(12345)
      require(game.ReplicatedStorage.Unknown)`,
    'src/game/ui/init.lua': '',
    'src/game/Config.luau': '',
    'places/map.rbxmx': undefined,
  });
  assert.deepEqual(result.hits, [[project, 'places/map.rbxmx'], [project, 'src/game/'], [source, 'src/game/ui/init.lua'], [source, 'src/game/Config.luau']]);
  assert.deepEqual(result.missing, [[project, 'src/removed'], [source, 'src/old.luau'], [source, 'src/game/Gone.luau']]);
});

test('仅标记有改动且实际可读的错误清单，忽略越界路径和其他技术栈', () => {
  for (const [stack, name] of [['flutter', 'pubspec.yaml'], ['roblox', 'default.project.json']]) {
    const input = { [name]: '{', ['other/' + name]: '{', ['large/' + name]: undefined };
    assert.deepEqual(scan(stack, input, [name, 'large/' + name]).issues, [name]);
  }
  assert.deepEqual(scan('flutter', { 'lib/main.dart': "import '../../ext.dart'; Image.asset('https://example.org/a');" }).missing, []);
  assert.deepEqual(scan('unity', { 'pubspec.yaml': '{' }).issues, []);
});
