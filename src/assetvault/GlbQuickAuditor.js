// GlbQuickAuditor.js — 零依赖纯 Node.js glTF 2.0 (.glb) 二进制快速健康审计与安全路径护栏。
// 严禁任何路径穿越（.. / 绝对路径 / 盘符）逃逸出 SharedAssets 根目录，不返回宿主绝对盘符。

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export const GLB_MAGIC_UINT32 = 0x46546c67; // 'glTF'
export const GLB_VERSION_SUPPORTED = 2;
export const GLB_CHUNK_TYPE_JSON = 0x4e4f534a; // 'JSON'
export const GLB_CHUNK_TYPE_BIN = 0x004e4942; // 'BIN\0'

const DRIVE_PREFIX_PATTERN = /^[a-zA-Z]:/;

/**
 * 将相对路径规范化为安全的 POSIX 相对路径（不以 `/` 开头、不含 `..` 与盘符）。
 * @param {string} rawRelativePath - 外部传入的相对路径。
 * @returns {string} 规范化后的 POSIX 相对路径。
 */
export function normalizeSafeRelativePath(rawRelativePath) {
  if (typeof rawRelativePath !== 'string' || !rawRelativePath.trim()) {
    const err = new Error('相对路径不能为空');
    err.code = 'ERR_INVALID_PATH';
    throw err;
  }
  const trimmed = rawRelativePath.trim();
  if (trimmed.includes('\0')) {
    const err = new Error('路径包含非法空字符');
    err.code = 'ERR_PATH_TRAVERSAL';
    throw err;
  }
  if (DRIVE_PREFIX_PATTERN.test(trimmed) || trimmed.startsWith('\\\\')) {
    const err = new Error('禁止传入绝对盘符或 UNC 路径');
    err.code = 'ERR_PATH_TRAVERSAL';
    throw err;
  }
  const slashRaw = trimmed.replace(/\\/g, '/');
  const withoutVirtualPrefix = /^\/shared-assets\//i.test(slashRaw)
    ? slashRaw.replace(/^\/shared-assets\//i, '')
    : slashRaw;
  if (
    withoutVirtualPrefix.startsWith('/') ||
    path.posix.isAbsolute(withoutVirtualPrefix) ||
    DRIVE_PREFIX_PATTERN.test(withoutVirtualPrefix)
  ) {
    const err = new Error('禁止传入绝对路径');
    err.code = 'ERR_PATH_TRAVERSAL';
    throw err;
  }
  const segments = withoutVirtualPrefix.split('/').filter((seg) => seg.length > 0);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || seg === '.')) {
    const err = new Error(`检测到路径穿越或非法相对段：${rawRelativePath}`);
    err.code = 'ERR_PATH_TRAVERSAL';
    throw err;
  }
  return segments.join('/');
}

/**
 * 将用户相对路径安全解析到 vaultRoot 目录内部，严格拦截任意逃逸企图。
 * @param {string} vaultRoot - 资产库根目录。
 * @param {string} rawRelativePath - 相对路径。
 * @returns {{ safeRelPath: string, absolutePath: string }} 安全相对路径与校验后的真实路径。
 */
export function resolveSafeVaultPath(vaultRoot, rawRelativePath) {
  if (typeof vaultRoot !== 'string' || !vaultRoot.trim()) {
    const err = new Error('vaultRoot 不能为空');
    err.code = 'ERR_INVALID_ROOT';
    throw err;
  }
  const safeRelPath = normalizeSafeRelativePath(rawRelativePath);
  const resolvedRoot = path.resolve(vaultRoot);
  const absolutePath = path.resolve(resolvedRoot, safeRelPath);
  const relativeCheck = path.relative(resolvedRoot, absolutePath);
  if (
    !relativeCheck ||
    relativeCheck === '..' ||
    relativeCheck.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeCheck)
  ) {
    const err = new Error(`路径越界拦截：${rawRelativePath}`);
    err.code = 'ERR_PATH_TRAVERSAL';
    throw err;
  }
  return { safeRelPath, absolutePath };
}

/**
 * 解析纯二进制 GLB 2.0 缓冲并提取三角面数、DrawCall、材质数、AABB、minY 与外部 URI。
 * @param {Buffer | Uint8Array} rawBuffer - GLB 二进制内容。
 * @returns {object} 审计指标对象。
 */
export function parseGlbHeaderAndMetrics(rawBuffer) {
  const buf = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer);
  const errors = [];
  const fileSizeBytes = buf.length;
  const fileSizeKB = Number((fileSizeBytes / 1024).toFixed(2));

  if (fileSizeBytes < 20) {
    return {
      validGlb: false,
      version: 0,
      fileSizeBytes,
      fileSizeKB,
      tris: 0,
      verts: 0,
      drawCalls: 0,
      meshes: 0,
      materials: 0,
      nodes: 0,
      skins: 0,
      animations: 0,
      minY: null,
      aabb: null,
      extURI: 0,
      externalUris: [],
      errors: ['GLB 文件头不足 20 字节'],
      pass: false,
    };
  }

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLength = buf.readUInt32LE(8);
  if (magic !== GLB_MAGIC_UINT32) errors.push(`无效 GLB Magic: 0x${magic.toString(16)}`);
  if (version !== GLB_VERSION_SUPPORTED) errors.push(`不支持的 glTF 版本: ${version}`);
  if (declaredLength !== fileSizeBytes) {
    errors.push(`头声明长度(${declaredLength})与实际字节数(${fileSizeBytes})不一致`);
  }

  const jsonChunkLength = buf.readUInt32LE(12);
  const jsonChunkType = buf.readUInt32LE(16);
  if (jsonChunkType !== GLB_CHUNK_TYPE_JSON) {
    errors.push(`首个 Chunk 类型非 JSON: 0x${jsonChunkType.toString(16)}`);
  }
  if (20 + jsonChunkLength > fileSizeBytes) {
    errors.push('JSON Chunk 长度超出文件末尾');
  }

  if (errors.length > 0) {
    return {
      validGlb: false,
      version,
      fileSizeBytes,
      fileSizeKB,
      tris: 0,
      verts: 0,
      drawCalls: 0,
      meshes: 0,
      materials: 0,
      nodes: 0,
      skins: 0,
      animations: 0,
      minY: null,
      aabb: null,
      extURI: 0,
      externalUris: [],
      errors,
      pass: false,
    };
  }

  let gltf = null;
  try {
    const jsonText = buf.toString('utf8', 20, 20 + jsonChunkLength).replace(/\0+$/, '');
    gltf = JSON.parse(jsonText);
  } catch (parseErr) {
    errors.push(`glTF JSON 解析失败: ${parseErr.message}`);
    return {
      validGlb: false,
      version,
      fileSizeBytes,
      fileSizeKB,
      tris: 0,
      verts: 0,
      drawCalls: 0,
      meshes: 0,
      materials: 0,
      nodes: 0,
      skins: 0,
      animations: 0,
      minY: null,
      aabb: null,
      extURI: 0,
      externalUris: [],
      errors,
      pass: false,
    };
  }

  const externalUris = [];
  for (const bufferItem of gltf.buffers || []) {
    if (typeof bufferItem?.uri === 'string' && !bufferItem.uri.startsWith('data:')) {
      externalUris.push(bufferItem.uri);
    }
  }
  for (const imageItem of gltf.images || []) {
    if (typeof imageItem?.uri === 'string' && !imageItem.uri.startsWith('data:')) {
      externalUris.push(imageItem.uri);
    }
  }

  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  let tris = 0;
  let verts = 0;
  let drawCalls = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const mesh of meshes) {
    for (const prim of mesh.primitives || []) {
      drawCalls += 1;
      const mode = prim.mode === undefined ? 4 : prim.mode;
      let indexCount = 0;
      if (prim.indices !== undefined && accessors[prim.indices]) {
        indexCount = accessors[prim.indices].count || 0;
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        indexCount = accessors[prim.attributes.POSITION].count || 0;
      }
      if (mode === 4) {
        tris += Math.floor(indexCount / 3);
      } else if (mode === 5 || mode === 6) {
        tris += Math.max(0, indexCount - 2);
      }

      const posAccessor = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : null;
      if (posAccessor) {
        verts += posAccessor.count || 0;
        if (Array.isArray(posAccessor.min) && Array.isArray(posAccessor.max) && posAccessor.min.length >= 3) {
          minX = Math.min(minX, posAccessor.min[0]);
          minY = Math.min(minY, posAccessor.min[1]);
          minZ = Math.min(minZ, posAccessor.min[2]);
          maxX = Math.max(maxX, posAccessor.max[0]);
          maxY = Math.max(maxY, posAccessor.max[1]);
          maxZ = Math.max(maxZ, posAccessor.max[2]);
        }
      }
    }
  }

  const hasBounds = Number.isFinite(minX) && Number.isFinite(maxX);
  const aabb = hasBounds
    ? {
        min: [Number(minX.toFixed(4)), Number(minY.toFixed(4)), Number(minZ.toFixed(4))],
        max: [Number(maxX.toFixed(4)), Number(maxY.toFixed(4)), Number(maxZ.toFixed(4))],
        size: [
          Number((maxX - minX).toFixed(4)),
          Number((maxY - minY).toFixed(4)),
          Number((maxZ - minZ).toFixed(4)),
        ],
      }
    : null;

  if (externalUris.length > 0) {
    errors.push(`检测到 ${externalUris.length} 处外部 URI 引用（要求全内嵌自包含 GLB）`);
  }
  if (drawCalls === 0) {
    errors.push('未检测到任何可渲染几何 Primitive');
  }

  return {
    validGlb: true,
    version,
    fileSizeBytes,
    fileSizeKB,
    tris,
    verts,
    drawCalls,
    meshes: meshes.length,
    materials: Array.isArray(gltf.materials) ? gltf.materials.length : 0,
    nodes: Array.isArray(gltf.nodes) ? gltf.nodes.length : 0,
    skins: Array.isArray(gltf.skins) ? gltf.skins.length : 0,
    animations: Array.isArray(gltf.animations) ? gltf.animations.length : 0,
    minY: hasBounds ? Number(minY.toFixed(4)) : null,
    aabb,
    extURI: externalUris.length,
    externalUris,
    errors,
    pass: errors.length === 0,
  };
}

/**
 * 针对 SharedAssets 内指定相对路径 .glb 执行安全二进制审计。
 * @param {string} vaultRoot - SharedAssets 根目录。
 * @param {string} rawRelativePath - 相对路径（如 `glb/team-heavy-weapons/heavy_truck_tire.glb`）。
 * @returns {Promise<object>} 完整审计报告（不含宿主绝对盘符）。
 */
export async function auditGlbFile(vaultRoot, rawRelativePath) {
  const { safeRelPath, absolutePath } = resolveSafeVaultPath(vaultRoot, rawRelativePath);
  if (!safeRelPath.toLowerCase().endsWith('.glb')) {
    const err = new Error(`仅支持审计 .glb 文件，收到：${safeRelPath}`);
    err.code = 'ERR_UNSUPPORTED_EXT';
    throw err;
  }
  const fileInfo = await stat(absolutePath);
  if (!fileInfo.isFile()) {
    const err = new Error(`目标不是常规文件：${safeRelPath}`);
    err.code = 'ERR_NOT_A_FILE';
    throw err;
  }
  const buffer = await readFile(absolutePath);
  const metrics = parseGlbHeaderAndMetrics(buffer);
  return {
    relativePath: safeRelPath,
    url: `/shared-assets/${safeRelPath}`,
    ...metrics,
  };
}
