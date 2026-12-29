import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** 创建正式入口及图片的合成身份，供 ASSETS 同批接入测试复用。 */
export function formalIntegrationFixture(repo, entryPath, assets = []) {
  const entryFile = join(repo, entryPath);
  if (!existsSync(entryFile)) {
    mkdirSync(dirname(entryFile), { recursive: true });
    writeFileSync(entryFile, '合成正式入口');
  }
  return {
    entryRef: { path: entryPath },
    images: assets.filter((item) => item.assetType === 'image').map((item) => ({
      assetId: item.assetId, outputRef: { path: item.output }, componentPath: `Canvas/${item.assetId}`,
    })),
  };
}
