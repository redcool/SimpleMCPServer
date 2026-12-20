// AssetVaultIndexer.js — 仓外 SharedAssets 全量内存倒排索引器（零重依赖、零硬编码绝对盘符）。
// 统一聚合 catalog.json、synty-boundaries.json、UI 贴图清单、专题子清单、展板预览图及预留扩展槽位。

import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  countFilesRecursive,
  enrichAssetFromSubManifest,
  inferCategoryFromEntry,
  normalizeVaultRelPath,
  readJsonSafe,
  registerPreview,
  scanPreviewImages,
  tokenizeSearchText,
} from './AssetVaultManifestHelpers.js';

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));

export { normalizeVaultRelPath, tokenizeSearchText };

export const RESERVED_VAULT_SLOTS = Object.freeze([
  'audio',
  'anim-library',
  'animations',
  'art-concepts',
  'previews',
  'portraits',
  'textures-ktx2',
]);

/**
 * 解析 SharedAssets 根目录：显式入参 > 环境变量 FT_SHARED_ASSETS_ROOT > 相对默认 ../../SharedAssets。
 * @param {string} [explicitRoot] - 可选显式路径。
 * @returns {string} 解析后的绝对根目录（仅用于内部 I/O，严禁外泄至协议返回值）。
 */
export function resolveSharedAssetsRoot(explicitRoot) {
  if (typeof explicitRoot === 'string' && explicitRoot.trim()) {
    return path.resolve(explicitRoot.trim());
  }
  const envRoot = process.env.FT_SHARED_ASSETS_ROOT;
  if (typeof envRoot === 'string' && envRoot.trim()) {
    return path.resolve(envRoot.trim());
  }
  return path.resolve(CURRENT_DIR, '../../SharedAssets');
}

function buildCatalogRecord(entry) {
  const relPath = normalizeVaultRelPath(entry.outputPath || entry.glbPath || entry.url || '');
  if (!relPath) return null;
  const lods = Array.isArray(entry.lods)
    ? entry.lods
        .map((l) => ({
          level: String(l.level || 'LOD'),
          relPath: normalizeVaultRelPath(l.glbPath || l.path || l.url || ''),
          tris: l.triangleCount ?? null,
          byteSize: l.byteSize ?? null,
        }))
        .filter((l) => l.relPath)
    : [];
  const lod1 = lods.find((l) => l.level.toUpperCase() === 'LOD1')?.relPath || null;
  const dims = Array.isArray(entry.dimensions) ? entry.dimensions.map((v) => Number(v)) : null;
  return {
    id: String(entry.id || relPath),
    name: String(entry.name || path.posix.basename(relPath, path.posix.extname(relPath))),
    title: String(entry.name || entry.id || ''),
    pack: String(entry.pack || 'general'),
    category: inferCategoryFromEntry(entry),
    kind: String(entry.kind || 'static-glb'),
    relPath,
    url: `/shared-assets/${relPath}`,
    lod1Path: lod1,
    lods,
    tris: typeof entry.triangleCount === 'number' ? entry.triangleCount : null,
    verts: typeof entry.vertexCount === 'number' ? entry.vertexCount : null,
    drawCalls: typeof entry.drawCalls === 'number' ? entry.drawCalls : null,
    byteSize: typeof entry.byteSize === 'number' ? entry.byteSize : null,
    dimensions: dims,
    aabb: dims ? { min: null, max: null, size: dims } : null,
    minY: null,
    pivot: null,
    snapGrid: null,
    collidersSummary: null,
    tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
    notes: typeof entry.notes === 'string' ? entry.notes : '',
    previewPaths: [],
  };
}

function mergeBoundaryItem(byKey, assets, b) {
  const relPath = normalizeVaultRelPath(b.glbPath || b.url || '');
  if (!relPath) return false;
  const collidersSummary = {
    boxColliders: Array.isArray(b.unityBoxColliders) ? b.unityBoxColliders.length : 0,
    meshColliders: Array.isArray(b.unityMeshColliders) ? b.unityMeshColliders.length : 0,
    prefabAssetPath: b.prefabAssetPath || null,
  };
  const size = Array.isArray(b.size) ? b.size : b.aabb?.size || null;
  const aabb = b.aabb || (size ? { min: b.min || null, max: b.max || null, size } : null);
  const rec = byKey.get(relPath) || byKey.get(b.id) || null;
  if (!rec) {
    const created = {
      id: String(b.id || relPath),
      name: String(b.name || path.posix.basename(relPath, '.glb')),
      title: String(b.name || b.id || ''),
      pack: `synty-${b.pack || 'modular'}`,
      category: String(b.category || 'modular'),
      kind: 'static-glb',
      relPath,
      url: `/shared-assets/${relPath}`,
      lod1Path: null,
      lods: [],
      tris: b.triangleCount ?? null,
      verts: b.vertexCount ?? null,
      drawCalls: b.materialCount ?? 1,
      byteSize: b.byteSize ?? null,
      dimensions: size,
      aabb,
      minY: typeof b.minY === 'number' ? b.minY : null,
      pivot: Array.isArray(b.pivotOffset) ? b.pivotOffset : null,
      snapGrid: b.snapGrid ?? null,
      collidersSummary,
      tags: ['synty-modular-kit', String(b.pack || ''), String(b.category || '')].filter(Boolean),
      notes: `Synty 边界实测模块 (${b.pack || 'modular'})`,
      previewPaths: [],
    };
    assets.push(created);
    byKey.set(relPath, created);
    byKey.set(created.id, created);
    return true;
  }
  rec.aabb = aabb;
  if (size) rec.dimensions = size;
  if (typeof b.minY === 'number') rec.minY = b.minY;
  if (Array.isArray(b.pivotOffset)) rec.pivot = b.pivotOffset;
  if (b.snapGrid !== undefined) rec.snapGrid = b.snapGrid;
  if (b.category) rec.category = String(b.category);
  rec.collidersSummary = collidersSummary;
  return true;
}

/**
 * 扫描 SharedAssets 根目录并构建完整内存倒排索引（全量相对路径，绝不泄露盘符）。
 * @param {string} [explicitRoot] - 可选资产库路径。
 * @returns {Promise<object>} 索引实例。
 */
export async function createAssetVaultIndex(explicitRoot) {
  const vaultRoot = resolveSharedAssetsRoot(explicitRoot);
  const warnings = [];
  const assets = [];
  const byKey = new Map();
  const previewMap = new Map();
  const uiSprites = [];

  // 1. 主索引 catalog.json
  const catalog = await readJsonSafe(path.join(vaultRoot, 'catalog.json'), warnings, 'catalog.json');
  for (const entry of catalog?.entries || []) {
    const rec = buildCatalogRecord(entry);
    if (!rec) continue;
    assets.push(rec);
    byKey.set(rec.relPath, rec);
    byKey.set(rec.id, rec);
    byKey.set(rec.name.toLowerCase(), rec);
  }

  // 2. 边界清单 synty-boundaries.json
  const boundaries = await readJsonSafe(
    path.join(vaultRoot, 'synty-boundaries.json'),
    warnings,
    'synty-boundaries.json'
  );
  let boundaryCount = 0;
  for (const b of Array.isArray(boundaries?.assets) ? boundaries.assets : []) {
    if (mergeBoundaryItem(byKey, assets, b)) boundaryCount += 1;
  }

  // 3. 专题 GLB 子清单 glb/*/manifest.json
  const glbRoot = path.join(vaultRoot, 'glb');
  if (existsSync(glbRoot)) {
    for (const dirEntry of await readdir(glbRoot, { withFileTypes: true })) {
      if (!dirEntry.isDirectory() || dirEntry.name.startsWith('.')) continue;
      const subManifest = await readJsonSafe(
        path.join(glbRoot, dirEntry.name, 'manifest.json'),
        warnings,
        `glb/${dirEntry.name}/manifest.json`
      );
      if (!subManifest) continue;
      const boardRaw =
        typeof subManifest.overviewBoard === 'string'
          ? subManifest.overviewBoard
          : subManifest.overviewBoard?.path || subManifest.boardPng || '';
      const boardPath = normalizeVaultRelPath(boardRaw);
      if (boardPath) {
        registerPreview(previewMap, boardPath, { pack: dirEntry.name, kind: 'board', title: `${dirEntry.name} 展板` });
      }
      for (const item of subManifest.items || subManifest.vehicles || subManifest.assets || []) {
        enrichAssetFromSubManifest(byKey, assets, dirEntry.name, item, boardPath);
      }
    }
  }

  // 4. 商业 UI 贴图清单 ui/*/manifest.json
  const uiRoot = path.join(vaultRoot, 'ui');
  if (existsSync(uiRoot)) {
    for (const dirEntry of await readdir(uiRoot, { withFileTypes: true })) {
      if (!dirEntry.isDirectory() || dirEntry.name.startsWith('.')) continue;
      const uiManifest = await readJsonSafe(
        path.join(uiRoot, dirEntry.name, 'manifest.json'),
        warnings,
        `ui/${dirEntry.name}/manifest.json`
      );
      if (!uiManifest) continue;
      const boardPath = normalizeVaultRelPath(uiManifest.overviewBoard || '');
      if (boardPath) {
        registerPreview(previewMap, boardPath, { pack: dirEntry.name, kind: 'ui-board', title: `${dirEntry.name} UI 展板` });
      }
      for (const item of uiManifest.items || []) {
        const relPath = normalizeVaultRelPath(item.relPath || item.url || '');
        if (!relPath) continue;
        uiSprites.push({
          id: String(item.id || relPath),
          name: String(item.name || path.posix.basename(relPath, '.png')),
          pack: dirEntry.name,
          category: String(item.category || 'misc'),
          relPath,
          url: `/shared-assets/${relPath}`,
          width: item.width ?? null,
          height: item.height ?? null,
          byteSize: item.byteSize ?? null,
          recommendedUse: String(item.recommendedUse || ''),
        });
      }
    }
  }

  // 5. 展板与预览图自动扫描 + 关联
  await scanPreviewImages(vaultRoot, 'glb', 'board', previewMap, warnings);
  await scanPreviewImages(vaultRoot, 'ui', 'ui-board', previewMap, warnings);
  await scanPreviewImages(vaultRoot, 'art-concepts', 'concept', previewMap, warnings);
  await scanPreviewImages(vaultRoot, 'previews', 'preview', previewMap, warnings);
  const previews = Array.from(previewMap.values());
  for (const asset of assets) {
    if (asset.previewPaths.length === 0) {
      const matched = previews.find((p) => p.pack === asset.pack);
      if (matched) asset.previewPaths.push(matched.relPath);
    }
  }

  // 6. 预留与扩展目录槽位状态探测（缺失优雅空集）
  const slots = {};
  for (const slotName of RESERVED_VAULT_SLOTS) {
    const slotPath = path.join(vaultRoot, slotName);
    const exists = existsSync(slotPath);
    const fileCount = exists ? await countFilesRecursive(slotPath, warnings) : 0;
    slots[slotName] = { exists, fileCount, status: fileCount > 0 ? 'active' : 'reserved-empty' };
  }

  // 7. 倒排词元索引
  const invertedIndex = new Map();
  assets.forEach((asset, idx) => {
    const haystack = [asset.id, asset.name, asset.title, asset.pack, asset.category, asset.notes, ...asset.tags].join(' ');
    for (const token of tokenizeSearchText(haystack)) {
      let bucket = invertedIndex.get(token);
      if (!bucket) {
        bucket = [];
        invertedIndex.set(token, bucket);
      }
      bucket.push(idx);
    }
  });

  return {
    vaultRoot,
    loadedAt: new Date().toISOString(),
    vaultExists: existsSync(vaultRoot),
    assets,
    uiSprites,
    previews,
    slots,
    boundaryCount,
    invertedIndex,
    warnings,
  };
}
