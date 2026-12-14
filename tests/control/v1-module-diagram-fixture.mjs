import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { frozenReview, put } from './controller-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 为模块方案审阅准备带可编辑源的实际图片和流程图文件。 */
export async function createModuleDiagramFixture(repo, prefix = 'approval') {
  const imagePath = `${prefix}/screen.png`;
  const diagramPath = `${prefix}/module-design.drawio`;
  const image = syntheticDesignPng('审阅项');
  await mkdir(dirname(join(repo, imagePath)), { recursive: true });
  await writeFile(join(repo, imagePath), image);
  await put(repo, diagramPath, `<mxGraphModel adaptiveColors="auto">
  <root>
    <mxCell id="0"/>
    <mxCell id="1" parent="0"/>
    <mxCell id="start" value="进入模块" vertex="1" parent="1">
      <mxGeometry x="40" y="40" width="140" height="60" as="geometry"/>
    </mxCell>
    <mxCell id="end" value="完成" vertex="1" parent="1">
      <mxGeometry x="220" y="40" width="140" height="60" as="geometry"/>
    </mxCell>
    <mxCell id="flow" value="提交" edge="1" source="start" target="end" parent="1">
      <mxGeometry relative="1" as="geometry"/>
    </mxCell>
  </root>
</mxGraphModel>\n`);
  const source = await frozenReview(repo, diagramPath);
  const item = {
    id: 'module-design-diagram', title: '模块设计图', description: '检查模块流程及要素',
    image: { ...await frozenReview(repo, imagePath), sourceHashes: [source.sha256] }, artifacts: [source],
  };
  return { item, image, diagramPath };
}
