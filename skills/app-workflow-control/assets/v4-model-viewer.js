import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const supportedExtensions = new Set([
  'KHR_lights_punctual', 'KHR_materials_anisotropy', 'KHR_materials_clearcoat',
  'KHR_materials_diffuse_roughness', 'KHR_materials_dispersion', 'KHR_materials_emissive_strength',
  'KHR_materials_ior', 'KHR_materials_iridescence', 'KHR_materials_sheen',
  'KHR_materials_specular', 'KHR_materials_transmission', 'KHR_materials_unlit',
  'KHR_materials_volume', 'KHR_mesh_quantization',
  'KHR_texture_transform', 'EXT_materials_bump', 'EXT_mesh_gpu_instancing',
  'EXT_texture_avif', 'EXT_texture_webp',
]);

/** 提取 GLB 的 JSON 元数据并拒绝联网依赖与不支持的强制扩展。 */
export function validateGlb(bytes) {
  if (bytes.byteLength < 20) throw new Error('GLB 文件不完整。');
  const header = new DataView(bytes);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2
    || header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a) {
    throw new Error('模型必须是完整的 GLB 2.0 文件。');
  }
  const size = header.getUint32(12, true);
  if (!size || 20 + size > bytes.byteLength) throw new Error('GLB 内容结构不完整。');
  let document;
  try {
    document = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, size)));
  } catch {
    throw new Error('GLB 模型结构无法读取。');
  }
  for (const extension of document.extensionsRequired || []) {
    if (!supportedExtensions.has(extension)) throw new Error(`当前预览不支持模型必需扩展 ${extension}。`);
  }
  // 仅允许文件自带资源，避免模型内容发起项目外部请求。
  const check = (value) => {
    if (!value || typeof value !== 'object') return;
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'uri' && (typeof entry !== 'string' || !entry.startsWith('data:'))) {
        throw new Error('模型包含外部资源，请使用自包含的 GLB。');
      }
      check(entry);
    }
  };
  check(document);
}

/** 解码 data URL，让内嵌资源不经过 fetch 或网络策略。 */
function decodeDataUri(uri) {
  const match = /^data:([^,]*),(.*)$/s.exec(uri);
  if (!match) throw new Error('模型中的内嵌资源格式无效。');
  const metadata = match[1];
  let bytes;
  try {
    if (/;base64$/i.test(metadata)) {
      const binary = atob(match[2]);
      bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    } else {
      const encoded = match[2];
      const numbers = [];
      for (let index = 0; index < encoded.length; index += 1) {
        if (encoded[index] === '%') {
          const hex = encoded.slice(index + 1, index + 3);
          if (!/^[0-9a-f]{2}$/i.test(hex)) throw new Error('无效的百分号编码');
          numbers.push(parseInt(hex, 16));
          index += 2;
        } else {
          const value = encoded.charCodeAt(index);
          if (value > 127) throw new Error('内嵌数据必须使用百分号编码');
          numbers.push(value);
        }
      }
      bytes = Uint8Array.from(numbers);
    }
  } catch {
    throw new Error('模型中的内嵌资源无法解码。');
  }
  return { bytes, mimeType: metadata.split(';')[0] };
}

/** 在浏览器缺少 ImageBitmap 时使用允许的 data 图片加载。 */
async function decodeImage(bytes, mimeType) {
  if (!/^image\/(?:png|jpeg|webp|avif)$/i.test(mimeType)) throw new Error('模型贴图必须是 PNG、JPEG、WebP 或 AVIF。');
  const blob = new Blob([bytes], { type: mimeType });
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const data = new Uint8Array(bytes);
  let binary = '';
  for (let index = 0; index < data.length; index += 16384) {
    binary += String.fromCharCode(...data.subarray(index, index + 16384));
  }
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('模型贴图无法解码。'));
    image.src = `data:${mimeType};base64,${btoa(binary)}`;
  });
}

/** 拦截 GLB 内嵌图像和 data 缓冲，保留 GLTFLoader 的纹理、采样和 UV 配置。 */
export function configureEmbeddedResources(loader) {
  const decodedImages = new Set();
  let disposed = false;
  loader.register((parser) => {
    const originalLoadBuffer = parser.loadBuffer.bind(parser);
    parser.loadBuffer = (index) => {
      const uri = parser.json.buffers[index]?.uri;
      if (uri === undefined) return originalLoadBuffer(index);
      if (!uri.startsWith('data:')) throw new Error('模型包含外部缓冲，请使用自包含的 GLB。');
      const { bytes } = decodeDataUri(uri);
      return Promise.resolve(bytes.buffer);
    };
    const sources = new Map();
    /** 同一图像只解码一次，其余贴图克隆纹理以保持各自采样器。 */
    function imageSource(index) {
      if (!sources.has(index)) {
        const image = parser.json.images[index];
        if (!image) throw new Error('模型贴图索引无效。');
        const source = image.bufferView !== undefined
          ? parser.getDependency('bufferView', image.bufferView).then((bytes) => ({ bytes, mimeType: image.mimeType }))
          : Promise.resolve().then(() => decodeDataUri(image.uri));
        const texture = source.then(async ({ bytes, mimeType }) => {
          const bitmap = await decodeImage(bytes, mimeType);
          if (disposed) {
            bitmap.close?.();
            throw new Error('模型预览已关闭。');
          }
          decodedImages.add(bitmap);
          const value = new THREE.Texture(bitmap);
          value.needsUpdate = true;
          value.userData.mimeType = mimeType;
          return value;
        });
        sources.set(index, texture);
      }
      return sources.get(index).then((texture) => texture.clone());
    }
    parser.loadImageSource = imageSource;
    return {
      name: 'APP_CREATOR_embedded_resources',
      // 预先解码确保损坏贴图报错，而不会被 GLTFLoader 静默忽略。
      beforeRoot() {
        return Promise.all((parser.json.images || []).map((_, index) => imageSource(index)));
      },
    };
  });
  return {
    /** 预加载中含未使用的贴图，切换模型时也必须释放其解码资源。 */
    dispose() {
      disposed = true;
      for (const image of decodedImages) image.close?.();
      decodedImages.clear();
    },
  };
}

/** 递归释放模型使用的几何、材质和纹理资源。 */
function releaseModel(root) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!material) continue;
      materials.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const texture of textures) {
    texture.dispose();
  }
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

/** 创建离线 GLB 模型预览器，支持旋转、平移、缩放及恢复视角。 */
function createV4ModelViewer(canvas, frameHost = window) {
  // 同一侧栏中的模型共用引擎，但绘制帧归当前卡片管理，挂起草稿或关闭时各自停止。
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const ambient = new THREE.HemisphereLight(0xffffff, 0x6e7783, 2.0);
  scene.add(ambient);
  const originals = new WeakMap();
  const light = new THREE.DirectionalLight(0xffffff, 2.2);
  light.position.set(4, 6, 8);
  scene.add(light);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url;
    throw new Error('模型包含外部资源，请使用自包含的 GLB。');
  });
  const loader = new GLTFLoader(manager);
  const embeddedResources = configureEmbeddedResources(loader);
  let model;
  let modelScenes = [];
  let mixer;
  let disposed = false;
  let frame;
  let previous;
  let initialPosition = new THREE.Vector3(0, 0, 4);
  let initialTarget = new THREE.Vector3();

  /** 根据容器尺寸更新画布，不改变模型原始比例。 */
  function resize() {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  /** 动画帧只由当前可见的预览器持有，切换条目时停止。 */
  function draw(time) {
    if (disposed) return;
    if (mixer && previous !== undefined) mixer.update(Math.min((time - previous) / 1000, 0.1));
    previous = time;
    controls.update();
    renderer.render(scene, camera);
    frame = frameHost.requestAnimationFrame(draw);
  }
  frame = frameHost.requestAnimationFrame(draw);

  return {
    /** 基于实际 GLB 计算镜头，默认播放文件的首个动画。 */
    async load(base64) {
      const binary = atob(base64);
      const view = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      validateGlb(view.buffer);
      const gltf = await loader.parseAsync(view.buffer, '');
      if (disposed) {
        for (const source of gltf.scenes) releaseModel(source);
        return;
      }
      if (model) {
        scene.remove(model);
        for (const source of modelScenes) releaseModel(source);
      }
      model = gltf.scene;
      modelScenes = gltf.scenes;
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) throw new Error('模型没有可显示的几何体。');
      const center = box.getCenter(new THREE.Vector3());
      const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.01);
      const distance = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.2;
      camera.near = Math.max(radius / 1000, 0.001);
      camera.far = Math.max(distance + radius * 10, 100);
      camera.updateProjectionMatrix();
      initialTarget = center.clone();
      initialPosition = center.clone().add(new THREE.Vector3(distance * 0.7, distance * 0.45, distance));
      this.reset();
      if (gltf.animations.length) {
        mixer = new THREE.AnimationMixer(model);
        mixer.clipAction(gltf.animations[0]).play();
      }
    },
    /** 只在查看器里试调，材质相对原值计算，重复拖动不会累计误差或改写 GLB。 */
    tune({ fill, key, angle, roughness, metalness, fov, speed }) {
      if (!model || disposed) return false;
      ambient.intensity = 2 * fill / 100;
      light.intensity = 2.2 * key / 100;
      const rad = angle * Math.PI / 180;
      light.position.set(4 * Math.cos(rad) + 8 * Math.sin(rad), 6, 8 * Math.cos(rad) - 4 * Math.sin(rad));
      camera.fov = fov;
      camera.updateProjectionMatrix();
      if (mixer) mixer.timeScale = speed / 100;
      model.traverse(node => {
        for (const material of [].concat(node.material ?? [])) {
          if (!material.isMeshStandardMaterial) continue;
          if (!originals.has(material)) originals.set(material, { roughness: material.roughness, metalness: material.metalness });
          const base = originals.get(material);
          material.roughness = THREE.MathUtils.clamp(base.roughness + roughness / 100, 0, 1);
          material.metalness = THREE.MathUtils.clamp(base.metalness + metalness / 100, 0, 1);
        }
      });
      return true;
    },
    /** 恢复按模型边界计算的初始视角。 */
    reset() {
      controls.target.copy(initialTarget);
      camera.position.copy(initialPosition);
      controls.update();
    },
    /** 释放 WebGL、控件监听和模型资源。 */
    dispose() {
      if (disposed) return;
      disposed = true;
      frameHost.cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      mixer?.stopAllAction();
      for (const source of modelScenes) releaseModel(source);
      embeddedResources.dispose();
      renderer.dispose();
    },
  };
}

window.createV4ModelViewer = createV4ModelViewer;
