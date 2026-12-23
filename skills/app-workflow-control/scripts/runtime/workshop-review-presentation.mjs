import { readFileSync } from 'node:fs';

/** 卡片与工坊总览共用同一套静态资源。代码只来自插件文件，审阅数据始终由宿主另行传入。 */
export function workshopReviewPresentation({ dashboard = false } = {}) {
  /** 从同一个目录读取内联资源，不引入远程样式、模块加载或运行时下载。 */
  const asset = (name) => readFileSync(new URL('../../assets/' + name, import.meta.url), 'utf8');
  const style = ['workshop-card-client.css', 'workshop-review-surface.css', 'workshop-review-visual.css', 'workshop-viewer.css', 'workshop-quality.css']
    .map(asset).join('\n');
  const script = [asset('workshop-viewer.js'), asset('workshop-review-visual.js'), asset('workshop-quality.js'),
    asset('workshop-review-guide.js'),
    dashboard ? asset('workshop-review-shell.js') : asset('workshop-quality-actions.js')]
    .join('\n;\n').replace(/<\/script/gi, '<\\/script');
  return { style, script };
}
