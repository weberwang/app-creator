import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  FRAME_ANIMATION_REPORT_SCHEMA,
  FRAME_ANIMATION_WORKFLOW_SCHEMA,
  checkFrameAnimationWorkflowFiles,
  validateFrameAnimationWorkflowContract,
} from "./frame-animation-workflow-contract.mjs";

/** 计算最小 PNG chunk CRC，测试工件只需有可读取的合法图集头。 */
function pngCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 构造指定 RGBA 尺寸的 PNG，避免测试依赖外部图像库。 */
function minimalPng(width, height) {
  const chunk = (type, data) => {
    const typeBytes = Buffer.from(type, "ascii");
    const body = Buffer.concat([typeBytes, data]);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(pngCrc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const scanlines = Buffer.alloc(height * (width * 4 + 1));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(scanlines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 构造完整视频抽帧合同；四帧用于确认帧数不再受旧三帧网格限制。 */
function buildFixtureFiles() {
  const fps = 12;
  const frameCount = 4;
  const sheet = minimalPng(16, 4);
  const video = Buffer.from("test video bytes");
  const prompt = Buffer.from("A small hero runs in place, side view, transparent background.\n");
  const preview = Buffer.from("<!doctype html><html><head><title>Preview</title></head><body>hero</body></html>\n");
  const frames = Array.from({ length: frameCount }, (_, index) => ({
    index,
    source_timestamp: index / fps,
  }));
  const report = {
    schema: FRAME_ANIMATION_REPORT_SCHEMA,
    status: "PASS",
    input: {
      video_path: "input/hero.mp4",
      fps,
      remove_background: true,
      width: 4,
      height: 4,
      display_width: 4,
      display_height: 4,
      source_fps: 30,
      duration_seconds: 1,
    },
    cell: {
      width: 4, height: 4, source_anchor: { x: 2, y: 3 },
      content_rect: { x: 0, y: 0, width: 4, height: 4 },
      target_anchor: { x: 2, y: 3 }, layout: "horizontal",
    },
    frames,
    animation: { key: "hero-run", texture_key: "hero-texture", frame_rate: fps, loop: true },
    phaser: {
      preload: {
        method: "this.load.spritesheet",
        key: "hero-texture",
        url: "assets/hero.png",
        frameConfig: { frameWidth: 4, frameHeight: 4, startFrame: 0, endFrame: frameCount - 1 },
      },
      anims: {
        key: "hero-run",
        textureKey: "hero-texture",
        frames: { method: "generateFrameNumbers", key: "hero-texture", start: 0, end: frameCount - 1 },
        frameRate: fps,
        repeat: -1,
      },
      sprite_origin: { x: 0.5, y: 0.75, target_anchor: { x: 2, y: 3 }, unit: "normalized-cell" },
      snippets: {},
    },
    artifacts: {
      sheet: { file: "public/assets/hero.png", width: 16, height: 4 },
      preview: { file: "reports/hero-preview.html" },
      report: { file: "reports/hero-atlas.json" },
    },
  };
  const reportBytes = Buffer.from(JSON.stringify(report, null, 2) + "\n");
  const files = new Map([
    ["evidence/hero-prompt.txt", prompt],
    ["input/hero.mp4", video],
    ["reports/hero-atlas.json", reportBytes],
    ["reports/hero-preview.html", preview],
    ["public/assets/hero.png", sheet],
  ]);
  const artifact = (file, bytes, extra = {}) => ({ file, ...extra });
  const contract = {
    schema: FRAME_ANIMATION_WORKFLOW_SCHEMA,
    status: "accepted",
    work_item_id: "work-item-video-atlas",
    candidate_version: "candidate-video-atlas",
    external_operation_authorized: false,
    settings: { fps, width: 4, height: 4, remove_background: true },
    video_prompt: artifact("evidence/hero-prompt.txt", prompt),
    source_video: artifact("input/hero.mp4", video),
    quality_report: artifact("reports/hero-atlas.json", reportBytes),
    preview: artifact("reports/hero-preview.html", preview),
    spritesheet: artifact("public/assets/hero.png", sheet, { runtime_url: "assets/hero.png" }),
  };
  const asset = {
    texture_key: "hero-texture",
    runtime_outputs: ["public/assets/hero.png"],
    frame_animation: contract,
  };
  return { files, asset, report, sheet, video };
}

/** 将夹具文件写入独立临时项目目录。 */
async function writeFixture() {
  const root = await mkdtemp(join(tmpdir(), "video-atlas-workflow-contract-"));
  const fixture = buildFixtureFiles();
  for (const [file, bytes] of fixture.files) {
    const target = join(root, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  return { root, fixture };
}

/** 运行静态与文件门并返回错误文本。 */
async function runGate(root, asset) {
  return checkFrameAnimationWorkflowFiles(asset, {
    projectRoot: root,
    workItemId: "work-item-video-atlas",
    candidateVersion: "candidate-video-atlas",
  });
}

/** 在临时目录上执行单个用例，并确保测试工件被清理。 */
async function withFixture(callback) {
  const { root, fixture } = await writeFixture();
  try { await callback(root, fixture); }
  finally { await rm(root, { recursive: true, force: true }); }
}

/** 重写报告文件并更新 manifest 对应的 SHA。 */
async function writeReport(root, fixture) {
  const bytes = Buffer.from(JSON.stringify(fixture.report, null, 2) + "\n");
  await writeFile(join(root, fixture.asset.frame_animation.quality_report.file), bytes);
}

/** 绑定共享视频中的固定动画区域，输出 cell 尺寸独立于源区域尺寸。 */
function bindFixtureRegion(fixture) {
  const region = { x: 80, y: 24, width: 160, height: 96 };
  fixture.asset.frame_animation.settings.region = { ...region };
  fixture.report.input.region = { ...region };
  fixture.report.input.display_width = 1366;
  fixture.report.input.display_height = 768;
  fixture.report.settings = { ...fixture.asset.frame_animation.settings, region: { ...region } };
  fixture.report.cell.source_anchor = { x: region.width / 2, y: region.height - 1 };
  fixture.report.cell.content_rect = { x: 0, y: 1, width: 4, height: 2 };
  const targetAnchor = { x: 2, y: 1 + (region.height - 1) * 2 / region.height };
  fixture.report.cell.target_anchor = targetAnchor;
  fixture.report.phaser.sprite_origin = {
    x: targetAnchor.x / 4, y: targetAnchor.y / 4, target_anchor: { ...targetAnchor }, unit: "normalized-cell",
  };
}

/** 模拟源区域等比缩放后上下留白，根锚点须跟随实际内容矩形变换。 */
function bindFixtureAnchor(fixture) {
  bindFixtureRegion(fixture);
  const anchor = { x: 80, y: 48 };
  fixture.asset.frame_animation.settings.anchor = { ...anchor };
  fixture.report.input.anchor = { ...anchor };
  fixture.report.settings.anchor = { ...anchor };
  fixture.report.cell.source_anchor = { ...anchor };
  fixture.report.cell.content_rect = { x: 0, y: 1, width: 4, height: 2 };
  fixture.report.cell.target_anchor = { x: 2, y: 2 };
  fixture.report.phaser.sprite_origin = {
    x: 0.5, y: 0.5, target_anchor: { x: 2, y: 2 }, unit: "normalized-cell",
  };
}

test("缺少视频抽帧合同或设置时静态合同失败", () => {
  assert(validateFrameAnimationWorkflowContract(undefined).some((message) => message.includes("必须是对象")));
  const { asset } = buildFixtureFiles();
  delete asset.frame_animation.settings;
  assert(validateFrameAnimationWorkflowContract(asset.frame_animation).some((message) => message.includes("settings")));
});

test("四帧视频抽帧报告通过静态合同和文件门", async () => {
  await withFixture(async (root, fixture) => {
    assert.deepEqual(validateFrameAnimationWorkflowContract(fixture.asset.frame_animation, {
      workItemId: "work-item-video-atlas",
      candidateVersion: "candidate-video-atlas",
    }), []);
    assert.deepEqual(await runGate(root, fixture.asset), []);
  });
});

test("帧动画输出允许 24 FPS，独立拒绝超限播放与合同，同时允许高帧率母片", async () => {
  await withFixture(async (root, fixture) => {
    fixture.asset.frame_animation.settings.fps = 24;
    fixture.report.input.fps = 24;
    fixture.report.animation.frame_rate = 24;
    fixture.report.phaser.anims.frameRate = 24;
    fixture.report.frames.forEach((frame) => { frame.source_timestamp = frame.index / 24; });
    await writeReport(root, fixture);
    assert.equal(fixture.report.input.source_fps, 30);
    assert.deepEqual(await runGate(root, fixture.asset), []);

    fixture.report.animation.frame_rate = 25;
    await writeReport(root, fixture);
    assert((await runGate(root, fixture.asset)).some((item) => item.includes("animation.frame_rate") && item.includes("24")));

    fixture.asset.frame_animation.settings.fps = 25;
    const errors = validateFrameAnimationWorkflowContract(fixture.asset.frame_animation);
    assert(errors.some((item) => item.includes("settings.fps") && item.includes("24")));
  });
});


test("质量报告必须声明 PASS", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.status = "FAIL";
    await writeReport(root, fixture);
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("quality_report.status 必须为 PASS")));
  });
});

test("预览文件必须可读且为 HTML，但摘要陈旧不阻断", async () => {
  await withFixture(async (root, fixture) => {
    await writeFile(join(root, fixture.asset.frame_animation.preview.file), "<html>changed</html>");
    const errors = await runGate(root, fixture.asset);
    assert.deepEqual(errors, []);
  });
});

test("可读取的视频来源即使摘要不匹配也不会阻断", async () => {
  await withFixture(async (root, fixture) => {
    const replacement = Buffer.from("replacement video bytes");
    await writeFile(join(root, fixture.asset.frame_animation.source_video.file), replacement);
    const errors = await runGate(root, fixture.asset);
    assert.deepEqual(errors, []);
  });
});

test("源视频摘要缺失或错误不阻断文件门", async () => {
  await withFixture(async (root, fixture) => {
    delete fixture.asset.frame_animation.source_video.sha256;
    const errors = await runGate(root, fixture.asset);
    assert.deepEqual(errors, []);
  });
});

test("实际抽帧 FPS 必须绑定 manifest 设置与 Phaser 播放帧率", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.input.fps = 15;
    fixture.report.animation.frame_rate = 15;
    fixture.report.phaser.anims.frameRate = 15;
    await writeReport(root, fixture);
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("input.fps 必须等于 settings.fps")));

    fixture.report.input.fps = 12;
    fixture.report.animation.frame_rate = 10;
    fixture.report.phaser.anims.frameRate = 10;
    await writeReport(root, fixture);
    const mismatchedAnimationErrors = await runGate(root, fixture.asset);
    assert(mismatchedAnimationErrors.some((message) => message.includes("animation.frame_rate 必须等于 input.fps")));
  });
});

test("抽帧 cell 尺寸必须匹配设置且 PNG 尺寸必须匹配帧数", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.cell.width = 8;
    fixture.report.phaser.preload.frameConfig.frameWidth = 8;
    await writeReport(root, fixture);
    const settingErrors = await runGate(root, fixture.asset);
    assert(settingErrors.some((message) => message.includes("cell.width 必须等于 settings.width")));

    const wrongSizeSheet = minimalPng(20, 4);
    await writeFile(join(root, fixture.asset.frame_animation.spritesheet.file), wrongSizeSheet);
    fixture.report.artifacts.sheet.width = 20;
    fixture.report.cell.width = 4;
    fixture.report.phaser.preload.frameConfig.frameWidth = 4;
    await writeReport(root, fixture);
    const pngErrors = await runGate(root, fixture.asset);
    assert(pngErrors.some((message) => message.includes("spritesheet 宽度必须等于 cell.width 乘帧数")));
  });
});

test("是否移除背景必须是布尔值并与合同设置一致", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.input.remove_background = false;
    await writeReport(root, fixture);
    const mismatchErrors = await runGate(root, fixture.asset);
    assert(mismatchErrors.some((message) => message.includes("input.remove_background 必须等于 settings.remove_background")));

    fixture.report.input.remove_background = "true";
    await writeReport(root, fixture);
    const typeErrors = await runGate(root, fixture.asset);
    assert(typeErrors.some((message) => message.includes("input.remove_background 必须是布尔值")));
  });
});

test("质量报告中的图集 SHA 缺失或陈旧不阻断真实 PNG 结构验收", async () => {
  await withFixture(async (root, fixture) => {
    await writeReport(root, fixture);
    const errors = await runGate(root, fixture.asset);
    assert.deepEqual(errors, []);
  });
});

test("Phaser preload 与 anims 帧范围必须覆盖完整图集", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.phaser.anims.frames.end = 2;
    await writeReport(root, fixture);
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("anims.frames 与实际帧范围不一致")));
  });
});

test("spritesheet runtime_url 必填且拒绝外部地址和路径逃逸", () => {
  for (const runtimeUrl of [undefined, "", "../hero.png", "assets\\hero.png", "https://cdn.example/hero.png", "%252e%252e/hero.png"]) {
    const { asset } = buildFixtureFiles();
    if (runtimeUrl === undefined) delete asset.frame_animation.spritesheet.runtime_url;
    else asset.frame_animation.spritesheet.runtime_url = runtimeUrl;
    const errors = validateFrameAnimationWorkflowContract(asset.frame_animation);
    assert(errors.some((message) => message.includes("spritesheet.runtime_url 必须是非空且安全的 Phaser URL")));
  }
});

test("提示词 JSON 必须可解析且网页预览必须是 HTML", async () => {
  await withFixture(async (root, fixture) => {
    const promptFile = "evidence/hero-prompt.json";
    const promptBytes = Buffer.from("{invalid");
    await writeFile(join(root, fixture.asset.frame_animation.video_prompt.file), promptBytes);
    fixture.asset.frame_animation.video_prompt.file = promptFile;
    await mkdir(dirname(join(root, promptFile)), { recursive: true });
    await writeFile(join(root, promptFile), promptBytes);
    await writeFile(join(root, fixture.asset.frame_animation.preview.file), "not html");
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("video_prompt JSON 格式无效")));
    assert(errors.some((message) => message.includes("preview 必须包含 HTML 根元素")));
  });
});

test("解析成功但根节点不是对象的报告不能通过", async () => {
  await withFixture(async (root, fixture) => {
    const bytes = Buffer.from("null\n");
    await writeFile(join(root, fixture.asset.frame_animation.quality_report.file), bytes);
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("解析结果必须是普通 JSON 对象")));
  });
});

test("Phaser preload URL 必须严格等于 spritesheet runtime_url", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.phaser.preload.url = "assets/other.png";
    await writeReport(root, fixture);
    const errors = await runGate(root, fixture.asset);
    assert(errors.some((message) => message.includes("preload.url 必须严格等于 spritesheet.runtime_url")));
  });
});

test("报告相对工件路径必须匹配 manifest，绝对路径作为诊断信息放行", async () => {
  await withFixture(async (root, fixture) => {
    fixture.report.artifacts.preview.file = "reports/other-preview.html";
    await writeReport(root, fixture);
    const relativePathErrors = await runGate(root, fixture.asset);
    assert(relativePathErrors.some((message) => message.includes("artifacts.preview.file 必须与 manifest 工件路径一致")));

    fixture.report.artifacts.sheet.file = "C:\\generated\\hero.png";
    fixture.report.artifacts.preview.file = "C:\\generated\\hero-preview.html";
    fixture.report.artifacts.report.file = "C:\\generated\\hero-report.json";
    await writeReport(root, fixture);
    assert.deepEqual(await runGate(root, fixture.asset), []);
  });
});

test("网页预览保留 HTML 检查但不要求图集 SHA meta", async () => {
  await withFixture(async (root, fixture) => {
    const badPreview = Buffer.from("<html><head></head></html>");
    await writeFile(join(root, fixture.asset.frame_animation.preview.file), badPreview);
    const errors = await runGate(root, fixture.asset);
    assert.deepEqual(errors, []);
  });
});

/** 区域必须使用完整的安全整数像素，避免越界和隐式坐标修正。 */
test("静态合同拒绝缺项、负数、零尺寸和非整数区域", () => {
  const invalidRegions = [
    null,
    {},
    { x: 0, y: 0, width: 4 },
    { x: -1, y: 0, width: 4, height: 4 },
    { x: 0, y: 0.5, width: 4, height: 4 },
    { x: 0, y: 0, width: 0, height: 4 },
    { x: 0, y: 0, width: "4", height: 4 },
    { x: Number.MAX_SAFE_INTEGER + 1, y: 0, width: 4, height: 4 },
  ];
  for (const region of invalidRegions) {
    const { asset } = buildFixtureFiles();
    asset.frame_animation.settings.region = region;
    assert(validateFrameAnimationWorkflowContract(asset.frame_animation).some((message) => message.includes("settings.region")));
  }
});

/** 同一视频的裁剪区域可以远大于输出 cell，文件门核对各自职责。 */
test("区域坐标、源尺寸与独立输出尺寸一致时通过文件门", async () => {
  await withFixture(async (root, fixture) => {
    bindFixtureRegion(fixture);
    await writeReport(root, fixture);
    assert.deepEqual(await runGate(root, fixture.asset), []);
  });
});

/** 共享视频的 SHA 相同不足以区分动画，区域也必须与清单绑定一致。 */
test("文件门拒绝清单、输入报告与抽帧设置的区域不一致", async () => {
  for (const target of ["input", "settings"]) {
    await withFixture(async (root, fixture) => {
      bindFixtureRegion(fixture);
      fixture.report[target].region.x += 1;
      await writeReport(root, fixture);
      const errors = await runGate(root, fixture.asset);
      assert(errors.some((message) => message.includes(target + ".region") && message.includes("settings.region")));
    });
  }
});

/** 任一侧有裁剪时都要完整记录，防止遗漏区域后冒用另一动画的产物。 */
test("区域模式不能遗漏清单或报告的区域绑定", async () => {
  for (const target of ["manifest", "input", "settings"]) {
    await withFixture(async (root, fixture) => {
      bindFixtureRegion(fixture);
      if (target === "manifest") delete fixture.asset.frame_animation.settings.region;
      else delete fixture.report[target].region;
      await writeReport(root, fixture);
      const errors = await runGate(root, fixture.asset);
      assert(errors.some((message) => message.includes("region")));
    });
  }
});

/** 裁剪框以自动旋转后的显示画布为准，不能套用编码前宽高。 */
test("区域必须位于报告的真实显示画布内", async () => {
  for (const mutation of [
    (fixture) => { fixture.report.input.display_width = 200; },
    (fixture) => { fixture.report.input.display_height = 100; },
    (fixture) => { delete fixture.report.input.display_width; },
    (fixture) => { fixture.report.input.region.height = 0; },
  ]) {
    await withFixture(async (root, fixture) => {
      bindFixtureRegion(fixture);
      mutation(fixture);
      await writeReport(root, fixture);
      const errors = await runGate(root, fixture.asset);
      assert(errors.some((message) => message.includes("input.region") || message.includes("display_")));
    });
  }
});

/** 动画根可位于区域中心或半像素位置，但必须是有限且完整的局部坐标。 */
test("静态合同拒绝无效局部锚点", () => {
  for (const anchor of [null, {}, { x: -1, y: 0 }, { x: 1, y: Infinity }, { x: "1", y: 2 }]) {
    const { asset } = buildFixtureFiles();
    asset.frame_animation.settings.anchor = anchor;
    assert(validateFrameAnimationWorkflowContract(asset.frame_animation).some((message) => message.includes("settings.anchor")));
  }
});

/** 用坐标变换验收锚点，避免文件格式通过而 Phaser 绑定留白边缘。 */
test("文件门检查局部锚点与缩放留白的实际变换", async () => {
  await withFixture(async (root, fixture) => {
    bindFixtureAnchor(fixture);
    await writeReport(root, fixture);
    assert.deepEqual(await runGate(root, fixture.asset), []);
    fixture.report.cell.target_anchor.y = 4;
    fixture.report.phaser.sprite_origin.y = 1;
    fixture.report.phaser.sprite_origin.target_anchor.y = 4;
    await writeReport(root, fixture);
    assert((await runGate(root, fixture.asset)).some((message) => message.includes("target_anchor") && message.includes("变换")));
  });
});

/** 清单、报告和实际内容矩形均参与绑定，不能单独改声明隐藏锚点漂移。 */
test("局部锚点绑定不能缺失、越界或与缩放内容不一致", async () => {
  for (const mutation of [
    (fixture) => { fixture.report.input.anchor.x += 1; },
    (fixture) => { delete fixture.report.settings.anchor; },
    (fixture) => { delete fixture.asset.frame_animation.settings.anchor; },
    (fixture) => { fixture.report.cell.source_anchor.y = 100; },
    (fixture) => { fixture.report.cell.content_rect.height = 5; },
    (fixture) => { delete fixture.report.cell.source_anchor; },
  ]) {
    await withFixture(async (root, fixture) => {
      bindFixtureAnchor(fixture);
      mutation(fixture);
      await writeReport(root, fixture);
      assert((await runGate(root, fixture.asset)).some((message) => message.includes("anchor") || message.includes("content_rect")));
    });
  }
});

/** 每份报告都须记录缩放布局，不能删掉字段绕过默认根点的变换校验。 */
test("整画布和区域报告均不能省略源锚点及内容矩形", async () => {
  for (const useRegion of [false, true]) {
    await withFixture(async (root, fixture) => {
      if (useRegion) bindFixtureRegion(fixture);
      delete fixture.report.cell.source_anchor;
      delete fixture.report.cell.content_rect;
      await writeReport(root, fixture);
      const errors = await runGate(root, fixture.asset);
      assert(errors.some((message) => message.includes("source_anchor")));
      assert(errors.some((message) => message.includes("content_rect")));
    });
  }
});

/** 未声明自定义根点时，即使目标点和 Phaser origin 自洽也不能替换默认根点。 */
test("默认源锚点必须绑定区域或整画布的底部中心", async () => {
  for (const useRegion of [false, true]) {
    await withFixture(async (root, fixture) => {
      if (useRegion) bindFixtureRegion(fixture);
      fixture.report.cell.source_anchor.y = 0;
      const target = fixture.report.cell.target_anchor;
      target.y = fixture.report.cell.content_rect.y;
      fixture.report.phaser.sprite_origin.y = target.y / fixture.report.cell.height;
      fixture.report.phaser.sprite_origin.target_anchor.y = target.y;
      await writeReport(root, fixture);
      assert((await runGate(root, fixture.asset)).some((message) => message.includes("source_anchor") && message.includes("默认")));
    });
  }
});

test("动画合同可省略网页，但声明预览后必须读取并绑定同批报告", async () => {
  await withFixture(async (root, fixture) => {
    const preview = fixture.asset.frame_animation.preview;
    delete fixture.asset.frame_animation.preview;
    delete fixture.report.artifacts.preview;
    await writeReport(root, fixture);
    assert.deepEqual(await runGate(root, fixture.asset), []);
    fixture.asset.frame_animation.preview = preview;
    assert((await runGate(root, fixture.asset)).some((error) => error.includes("同时声明")));
    fixture.report.artifacts.preview = { file: preview.file };
    await writeReport(root, fixture);
    assert.deepEqual(await runGate(root, fixture.asset), []);
    await rm(join(root, preview.file));
    assert((await runGate(root, fixture.asset)).some((error) => error.includes("preview")));
  });
});
