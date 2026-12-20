// AssetVaultManifestHelpers.js — SharedAssets 清单规范化、展板扫描与词元分词纯辅助子单元。
// 严禁反向导入 AssetVaultIndexer / AssetVaultMcpServer，严守 0 跨模块 import 与 0 绝对盘符。

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const DRIVE_LETTER_PATTERN = /^[a-zA-Z]:[\\/]/;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const UI_SPRITE_SUBDIRS = new Set(['frames', 'bars', 'buttons', 'slots', 'icons', 'decals']);

/**
 * 规范化资产相对路径（统一 POSIX 斜杠、剥离 `/shared-assets/` 前缀并拒绝盘符）。
 * @param {string} rawPath - 原始相对路径。
 * @returns {string} 干净相对路径或空串。
 */
export function normalizeVaultRelPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '';
  const cleaned = rawPath.trim().replace(/\\/g, '/');
  if (DRIVE_LETTER_PATTERN.test(cleaned)) return '';
  return cleaned.replace(/^\/shared-assets\//i, '').replace(/^\/+/, '');
}

/**
 * 对中英文文本做轻量倒排分词（英文按词切分 + 中文单字与双字切片），支持中英文混搜。
 * @param {string} text - 待分词文本。
 * @returns {string[]} 去重后的词元列表。
 */
export function tokenizeSearchText(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const lower = text.toLowerCase();
  const tokens = new Set();
  for (const word of lower.match(/[a-z0-9]+/g) || []) tokens.add(word);
  for (const run of lower.match(/[\u4e00-\u9fff]+/g) || []) {
    tokens.add(run);
    for (let i = 0; i < run.length; i += 1) {
      tokens.add(run[i]);
      if (i + 1 < run.length) tokens.add(run.slice(i, i + 2));
    }
  }
  return Array.from(tokens);
}

/** 安全读取 JSON 文件，异常写入 warnings 绝不静默吞错。 */
export async function readJsonSafe(filePath, warnings, label) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    warnings.push(`读取 ${label} 失败: ${error.message}`);
    return null;
  }
}

/** 递归统计槽位目录中的常规文件数，异常记入 warnings。 */
export async function countFilesRecursive(dirPath, warnings) {
  if (!existsSync(dirPath)) return 0;
  let total = 0;
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += await countFilesRecursive(full, warnings);
      else if (entry.isFile()) total += 1;
    }
  } catch (error) {
    warnings.push(`统计目录 ${path.basename(dirPath)} 失败: ${error.message}`);
  }
  return total;
}

/** 根据资产 ID / 包名 / kind 推断统一语义分类。 */
export function inferCategoryFromEntry(entry) {
  if (entry.category) return String(entry.category);
  const pack = String(entry.pack || '').toLowerCase();
  const id = String(entry.id || '').toLowerCase();
  if (pack.includes('weapon') || id.includes('wpn_') || id.includes('heavy_')) return 'weapon';
  if (pack.includes('vehicle') || id.includes('veh_') || id.includes('buggy')) return 'vehicle';
  if (pack.includes('houdini') || id.includes('arena_') || id.includes('track_')) return 'landmark';
  if (pack.includes('character') || id.includes('npc_') || id.includes('hero_') || entry.kind === 'character-glb') {
    return 'character';
  }
  if (entry.kind === 'texture' || pack.includes('texture')) return 'texture';
  return String(entry.kind || 'prop');
}

/** 登记展板或预览图条目至去重 Map。 */
export function registerPreview(previewMap, rawRelPath, meta) {
  const relPath = normalizeVaultRelPath(rawRelPath);
  if (!relPath) return;
  if (!previewMap.has(relPath)) {
    previewMap.set(relPath, {
      relPath,
      url: `/shared-assets/${relPath}`,
      pack: meta.pack || 'general',
      kind: meta.kind || 'board',
      title: meta.title || path.posix.basename(relPath),
      assetIds: meta.assetId ? [meta.assetId] : [],
    });
  } else if (meta.assetId) {
    const existing = previewMap.get(relPath);
    if (!existing.assetIds.includes(meta.assetId)) existing.assetIds.push(meta.assetId);
  }
}

/** 递归扫描展板与概念预览图（自动跳过单个 UI 精灵分桶目录与隐藏目录）。 */
export async function scanPreviewImages(vaultRoot, subDir, kind, previewMap, warnings) {
  const rootDir = path.join(vaultRoot, subDir);
  if (!existsSync(rootDir)) return;
  async function walk(currentDir, relPrefix) {
    let entries = [];
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch (error) {
      warnings.push(`扫描预览目录 ${relPrefix} 失败: ${error.message}`);
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'textures' || entry.name === 'tmp') continue;
      const rel = `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (subDir === 'ui' && UI_SPRITE_SUBDIRS.has(entry.name.toLowerCase())) continue;
        await walk(path.join(currentDir, entry.name), rel);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!IMAGE_EXTENSIONS.has(ext)) continue;
        const segments = rel.split('/');
        const pack = segments.length >= 3 ? segments[1] : subDir;
        const isPreview =
          subDir === 'art-concepts' ||
          subDir === 'previews' ||
          /展板|总览|对比|preview|board/i.test(entry.name);
        if (isPreview) {
          registerPreview(previewMap, rel, { pack, kind, title: path.posix.basename(entry.name, ext) });
        }
      }
    }
  }
  await walk(rootDir, subDir);
}

/** 用专题子清单信息补充或创建资产条目（补齐中文标题、LOD1、枢轴与关联展板）。 */
export function enrichAssetFromSubManifest(byKey, assetList, packName, rawItem, boardPath) {
  const relPath = normalizeVaultRelPath(
    rawItem.glbPath || rawItem.outputPath || rawItem.lod0?.glbPath || rawItem.path || ''
  );
  if (!relPath) return;
  const itemName = String(rawItem.name || rawItem.id || path.posix.basename(relPath, '.glb'));
  const existing = byKey.get(relPath) || byKey.get(rawItem.id) || byKey.get(`${packName}/${itemName}`) || null;
  const lod1Path = normalizeVaultRelPath(rawItem.lod1GlbPath || rawItem.lod1?.glbPath || '');
  const dims = Array.isArray(rawItem.dimensionsMeters)
    ? rawItem.dimensionsMeters
    : Array.isArray(rawItem.lod0?.dimensions)
      ? rawItem.lod0.dimensions
      : null;

  if (existing) {
    if (rawItem.title || rawItem.cnName) existing.title = String(rawItem.title || rawItem.cnName);
    const extra = [rawItem.roleTag, rawItem.recipe, rawItem.description].filter(Boolean).join(' | ');
    if (extra) existing.notes = existing.notes ? `${existing.notes} | ${extra}` : extra;
    if (lod1Path && !existing.lod1Path) existing.lod1Path = lod1Path;
    if (Array.isArray(rawItem.pivot)) existing.pivot = rawItem.pivot;
    if (typeof rawItem.minY === 'number') existing.minY = rawItem.minY;
    if (Array.isArray(rawItem.aabbMin) && Array.isArray(rawItem.aabbMax)) {
      existing.aabb = { min: rawItem.aabbMin, max: rawItem.aabbMax, size: dims || existing.dimensions };
    }
    if (dims && !existing.dimensions) existing.dimensions = dims;
    if (boardPath && !existing.previewPaths.includes(boardPath)) existing.previewPaths.push(boardPath);
    return;
  }

  const created = {
    id: String(rawItem.id || `${packName}/${itemName}`),
    name: itemName,
    title: String(rawItem.title || rawItem.cnName || itemName),
    pack: packName,
    category: inferCategoryFromEntry({ pack: packName, id: itemName, category: rawItem.category }),
    kind: 'static-glb',
    relPath,
    url: `/shared-assets/${relPath}`,
    lod1Path: lod1Path || null,
    lods: lod1Path
      ? [
          { level: 'LOD0', relPath, tris: rawItem.lod0Triangles ?? rawItem.lod0?.totalTris ?? null },
          { level: 'LOD1', relPath: lod1Path, tris: rawItem.lod1Triangles ?? rawItem.lod1?.totalTris ?? null },
        ]
      : [],
    tris: rawItem.triangleCount ?? rawItem.lod0Triangles ?? rawItem.lod0?.totalTris ?? null,
    verts: rawItem.vertexCount ?? rawItem.lod0Vertices ?? null,
    drawCalls: rawItem.drawCalls ?? 1,
    byteSize: rawItem.byteSize ?? rawItem.lod0ByteSize ?? rawItem.lod0?.byteSize ?? null,
    dimensions: dims,
    aabb: dims ? { min: rawItem.aabbMin || null, max: rawItem.aabbMax || null, size: dims } : null,
    minY: typeof rawItem.minY === 'number' ? rawItem.minY : null,
    pivot: Array.isArray(rawItem.pivot) ? rawItem.pivot : null,
    snapGrid: null,
    collidersSummary: null,
    tags: Array.isArray(rawItem.tags) ? rawItem.tags : [packName],
    notes: [rawItem.roleTag, rawItem.recipe, rawItem.description].filter(Boolean).join(' | '),
    previewPaths: boardPath ? [boardPath] : [],
  };
  assetList.push(created);
  byKey.set(relPath, created);
  byKey.set(created.id, created);
}
