// AssetVaultQueryEngine.js — AssetVault 内存倒排索引纯查询逻辑单元（统计/分包/语义检索/边界/UI/展板）。
// 纯计算无外部 I/O，返回值严守相对路径规范（0 绝对盘符）。

import { tokenizeSearchText } from './AssetVaultIndexer.js';

function clampLimit(rawLimit, defaultValue = 20, maxValue = 100) {
  const num = Number(rawLimit);
  if (!Number.isFinite(num) || num <= 0) return defaultValue;
  return Math.min(Math.floor(num), maxValue);
}

/**
 * 汇总资产库总览指标（分类数/包数/GLB 总数/UI PNG 数/边界覆盖率/预留槽位状态）。
 * @param {object} index - createAssetVaultIndex 返回的内存索引。
 * @returns {object} 统计摘要。
 */
export function queryVaultStats(index) {
  const packSet = new Set();
  const categoryCounts = {};
  let glbCount = 0;
  let withBoundsCount = 0;
  let withLod1Count = 0;

  for (const asset of index.assets) {
    packSet.add(asset.pack);
    categoryCounts[asset.category] = (categoryCounts[asset.category] || 0) + 1;
    if (asset.relPath.toLowerCase().endsWith('.glb')) glbCount += 1;
    if (asset.dimensions || asset.aabb) withBoundsCount += 1;
    if (asset.lod1Path) withLod1Count += 1;
  }

  const totalAssets = index.assets.length;
  const boundsCoveragePct = totalAssets > 0 ? Number(((withBoundsCount / totalAssets) * 100).toFixed(1)) : 0;
  const uiGroups = {};
  for (const sprite of index.uiSprites) {
    uiGroups[sprite.category] = (uiGroups[sprite.category] || 0) + 1;
  }

  return {
    loadedAt: index.loadedAt,
    vaultExists: index.vaultExists,
    totalAssets,
    glbCount,
    withLod1Count,
    packCount: packSet.size,
    categoryCount: Object.keys(categoryCounts).length,
    categoryCounts,
    uiSpriteCount: index.uiSprites.length,
    uiGroups,
    syntyBoundaryCount: index.boundaryCount,
    boundsCoveragePct,
    previewCount: index.previews.length,
    slots: index.slots,
    warningCount: index.warnings.length,
  };
}

/**
 * 列出所有商业包与自产专题包及其件数与关联展板。
 * @param {object} index - 内存索引。
 * @returns {{ packCount: number, packs: object[] }} 分包列表。
 */
export function queryVaultPacks(index) {
  const map = new Map();
  for (const asset of index.assets) {
    let entry = map.get(asset.pack);
    if (!entry) {
      entry = { pack: asset.pack, count: 0, glbCount: 0, lod1Count: 0, categories: new Set(), previews: [] };
      map.set(asset.pack, entry);
    }
    entry.count += 1;
    if (asset.relPath.toLowerCase().endsWith('.glb')) entry.glbCount += 1;
    if (asset.lod1Path) entry.lod1Count += 1;
    entry.categories.add(asset.category);
  }
  for (const sprite of index.uiSprites) {
    const key = `ui/${sprite.pack}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { pack: key, count: 0, glbCount: 0, lod1Count: 0, categories: new Set(['ui-sprite']), previews: [] };
      map.set(key, entry);
    }
    entry.count += 1;
  }
  for (const p of index.previews) {
    const target = map.get(p.pack) || map.get(`ui/${p.pack}`);
    if (target && !target.previews.includes(p.relPath)) target.previews.push(p.relPath);
  }

  const packs = Array.from(map.values())
    .map((item) => ({
      pack: item.pack,
      count: item.count,
      glbCount: item.glbCount,
      lod1Count: item.lod1Count,
      categories: Array.from(item.categories).sort(),
      previews: item.previews.slice(0, 5),
    }))
    .sort((a, b) => b.count - a.count || a.pack.localeCompare(b.pack));

  return { packCount: packs.length, packs };
}

/**
 * 多维语义组合检索（中英文关键词 + pack/category/maxTris/宽高区间/hasLod1/limit）。
 * @param {object} index - 内存索引。
 * @param {object} [params] - 检索参数。
 * @returns {{ totalMatched: number, returned: number, items: object[] }} 检索结果。
 */
export function querySearchAssets(index, params = {}) {
  const queryText = typeof params.query === 'string' ? params.query.trim() : '';
  const packFilter = typeof params.pack === 'string' && params.pack.trim() ? params.pack.trim().toLowerCase() : null;
  const catFilter =
    typeof params.category === 'string' && params.category.trim() ? params.category.trim().toLowerCase() : null;
  const maxTris = Number.isFinite(Number(params.maxTris)) && params.maxTris !== '' ? Number(params.maxTris) : null;
  const minW = Number.isFinite(Number(params.minWidth)) && params.minWidth !== '' ? Number(params.minWidth) : null;
  const maxW = Number.isFinite(Number(params.maxWidth)) && params.maxWidth !== '' ? Number(params.maxWidth) : null;
  const minH = Number.isFinite(Number(params.minHeight)) && params.minHeight !== '' ? Number(params.minHeight) : null;
  const maxH = Number.isFinite(Number(params.maxHeight)) && params.maxHeight !== '' ? Number(params.maxHeight) : null;
  const hasLod1 = typeof params.hasLod1 === 'boolean' ? params.hasLod1 : null;
  const limit = clampLimit(params.limit, 20, 100);

  const tokens = tokenizeSearchText(queryText);
  const scoreMap = new Map();

  if (tokens.length > 0) {
    for (const token of tokens) {
      const exactList = index.invertedIndex.get(token) || [];
      for (const idx of exactList) {
        scoreMap.set(idx, (scoreMap.get(idx) || 0) + (token.length >= 2 ? 4 : 1));
      }
      // 英文前缀子串补充匹配（如 "mech" 命中 "mech_leg" / "mecha"）
      if (/^[a-z0-9]{2,}$/.test(token)) {
        for (const [dictToken, idxList] of index.invertedIndex.entries()) {
          if (dictToken !== token && dictToken.includes(token)) {
            for (const idx of idxList) {
              scoreMap.set(idx, (scoreMap.get(idx) || 0) + 2);
            }
          }
        }
      }
    }
  } else {
    index.assets.forEach((_, idx) => scoreMap.set(idx, 1));
  }

  const lowerQuery = queryText.toLowerCase();
  const candidates = [];
  for (const [idx, baseScore] of scoreMap.entries()) {
    const asset = index.assets[idx];
    if (packFilter && !asset.pack.toLowerCase().includes(packFilter)) continue;
    if (catFilter && asset.category.toLowerCase() !== catFilter) continue;
    if (maxTris !== null && (asset.tris === null || asset.tris > maxTris)) continue;
    if (hasLod1 === true && !asset.lod1Path) continue;
    if (hasLod1 === false && asset.lod1Path) continue;

    const width = asset.dimensions ? asset.dimensions[0] : null;
    const height = asset.dimensions ? asset.dimensions[1] : null;
    if (minW !== null && (width === null || width < minW)) continue;
    if (maxW !== null && (width === null || width > maxW)) continue;
    if (minH !== null && (height === null || height < minH)) continue;
    if (maxH !== null && (height === null || height > maxH)) continue;

    let bonus = 0;
    if (lowerQuery) {
      if (asset.name.toLowerCase().includes(lowerQuery) || asset.title.toLowerCase().includes(lowerQuery)) bonus += 10;
      if (asset.notes.toLowerCase().includes(lowerQuery)) bonus += 5;
    }
    candidates.push({ asset, score: baseScore + bonus });
  }

  candidates.sort((a, b) => b.score - a.score || (a.asset.tris ?? 1e9) - (b.asset.tris ?? 1e9));
  const sliced = candidates.slice(0, limit).map(({ asset, score }) => ({
    id: asset.id,
    name: asset.name,
    title: asset.title,
    pack: asset.pack,
    category: asset.category,
    relPath: asset.relPath,
    url: asset.url,
    tris: asset.tris,
    dimensionsMeters: asset.dimensions,
    lod1Path: asset.lod1Path,
    previewPaths: asset.previewPaths,
    score,
  }));

  return { totalMatched: candidates.length, returned: sliced.length, items: sliced };
}

/**
 * 按资产 ID、文件名或相对路径精准查询包围盒 AABB、minY、pivot、Collider 与 LOD 列表。
 * @param {object} index - 内存索引。
 * @param {string} queryId - 资产 ID 或文件名。
 * @returns {object} 边界详情。
 */
export function queryAssetBounds(index, queryId) {
  const needle = typeof queryId === 'string' ? queryId.trim().toLowerCase() : '';
  if (!needle) return { found: false, query: queryId, message: '请提供资产 id 或文件名' };
  const bareNeedle = needle.replace(/\.glb$/i, '');

  const asset =
    index.assets.find((a) => a.id.toLowerCase() === needle || a.relPath.toLowerCase() === needle) ||
    index.assets.find((a) => a.name.toLowerCase() === bareNeedle || a.id.toLowerCase().endsWith(`/${bareNeedle}`)) ||
    index.assets.find((a) => a.name.toLowerCase().includes(bareNeedle) || a.title.toLowerCase().includes(needle)) ||
    null;

  if (!asset) return { found: false, query: queryId, message: `未找到匹配资产：${queryId}` };
  const dims = asset.dimensions || asset.aabb?.size || null;
  return {
    found: true,
    id: asset.id,
    name: asset.name,
    title: asset.title,
    pack: asset.pack,
    category: asset.category,
    relPath: asset.relPath,
    url: asset.url,
    tris: asset.tris,
    drawCalls: asset.drawCalls,
    aabb: asset.aabb,
    size: dims,
    width: dims ? dims[0] : null,
    height: dims ? dims[1] : null,
    depth: dims ? dims[2] : null,
    minY: asset.minY,
    pivot: asset.pivot,
    snapGrid: asset.snapGrid,
    collidersSummary: asset.collidersSummary,
    lods: asset.lods,
    lod1Path: asset.lod1Path,
    previewPaths: asset.previewPaths,
  };
}

/**
 * 按分组与关键词检索商业 HUD UI PNG 精灵。
 * @param {object} index - 内存索引。
 * @param {object} [params] - 过滤条件。
 * @returns {object} 匹配精灵列表。
 */
export function queryUiSprites(index, params = {}) {
  const group = typeof params.group === 'string' ? params.group.trim().toLowerCase() : '';
  const category = typeof params.category === 'string' ? params.category.trim().toLowerCase() : '';
  const groupFilter = group || category || null;
  const kw = typeof params.query === 'string' ? params.query.trim().toLowerCase() : '';
  const packFilter = typeof params.pack === 'string' ? params.pack.trim().toLowerCase() : '';
  const limit = clampLimit(params.limit, 30, 200);

  const matched = index.uiSprites.filter((item) => {
    if (groupFilter && item.category.toLowerCase() !== groupFilter) return false;
    if (packFilter && !item.pack.toLowerCase().includes(packFilter)) return false;
    if (kw) {
      const hay = `${item.id} ${item.name} ${item.category} ${item.recommendedUse}`.toLowerCase();
      return hay.includes(kw);
    }
    return true;
  });

  return {
    totalMatched: matched.length,
    returned: Math.min(matched.length, limit),
    items: matched.slice(0, limit),
  };
}

/**
 * 返回指定包、资产或关键词对应的高清展板与预览图相对路径。
 * @param {object} index - 内存索引。
 * @param {object} [params] - 查询参数（pack / assetId / query / limit）。
 * @returns {object} 匹配预览图列表。
 */
export function queryPreviews(index, params = {}) {
  const pack = typeof params.pack === 'string' ? params.pack.trim().toLowerCase() : '';
  const assetId = typeof params.assetId === 'string' ? params.assetId.trim().toLowerCase() : '';
  const kw = typeof params.query === 'string' ? params.query.trim().toLowerCase() : '';
  const limit = clampLimit(params.limit, 20, 100);

  const resultMap = new Map();
  if (assetId) {
    const bounds = queryAssetBounds(index, assetId);
    if (bounds.found) {
      for (const p of bounds.previewPaths || []) {
        const entry = index.previews.find((item) => item.relPath === p);
        resultMap.set(p, entry || { relPath: p, url: `/shared-assets/${p}`, pack: bounds.pack, kind: 'board', title: bounds.title });
      }
    }
  }

  for (const item of index.previews) {
    if (pack && !item.pack.toLowerCase().includes(pack) && !item.relPath.toLowerCase().includes(pack)) continue;
    if (kw) {
      const hay = `${item.relPath} ${item.pack} ${item.title} ${item.kind}`.toLowerCase();
      if (!hay.includes(kw)) continue;
    }
    if (!assetId || pack || kw) resultMap.set(item.relPath, item);
  }

  const list = Array.from(resultMap.values());
  return { totalMatched: list.length, returned: Math.min(list.length, limit), items: list.slice(0, limit) };
}
