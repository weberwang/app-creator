# 三维材质与贴图生产专项说明

## 低模回贴步骤

### Meshy 低模的本地 PBR 与法线贴图

1. 读取[第二张工坊审阅卡](../../app-workflow-control/references/stage5-review-cards.md#meshy-production-reviews)的确认结果，接收该版本的低模、展开后的 UV、材质槽和三角化基准。在版本化派生 `.blend` 中制作，几何、UV 和槽位结构沿用该版本。
2. 使用本地材质工具按同一 UV 制作基础色、粗糙度、金属度及目标着色器所需的 PBR 通道。按材质分区制作高度细节，生成切线空间法线图，或用低模自身的程序凹凸材质进行同模烘焙。依据实际表面结构制作高度，避免把基础色明暗当作凹凸。法线制作以已确认的低模及其材质为输入。[Blender Bump 节点](https://docs.blender.org/manual/en/4.5/render/shader_nodes/vector/bump.html) · [烘焙与切线空间](https://docs.blender.org/manual/en/4.5/render/cycles/baking.html)
3. 在正式低模上回贴检查纹理定位、UV 接缝、法线方向和目标着色器的通道约定。基础色按 sRGB，法线与标量按线性数据导出。送审时关联可编辑源、贴图文件和已确认的低模。
