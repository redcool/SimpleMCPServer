// AssetVaultMcpServer.js — 零第三方依赖标准 MCP stdio JSON-RPC 2.0 服务端。
// 同时兼容 NDJSON 换行帧与 Content-Length 帧，无缝对接 SimpleMcpServer (toolsPrefix: "assetvault")。

import { createAssetVaultIndex, resolveSharedAssetsRoot } from './AssetVaultIndexer.js';
import {
  queryAssetBounds,
  queryPreviews,
  querySearchAssets,
  queryUiSprites,
  queryVaultPacks,
  queryVaultStats,
} from './AssetVaultQueryEngine.js';
import { auditGlbFile } from './GlbQuickAuditor.js';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const ASSET_VAULT_SERVER_INFO = Object.freeze({
  name: 'ft-asset-vault-mcp',
  version: '0.1.6.0',
});

export const ASSET_VAULT_TOOLS = Object.freeze([
  {
    name: 'assetvault.stats',
    description: '获取 SharedAssets 公共资产库总览（分类/包数/GLB数/UI PNG数/边界覆盖率/展板数/预留槽位状态）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'assetvault.list_packs',
    description: '列出 SharedAssets 所有商业资源包与自产专题包、件数及对应预览展板路径。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'assetvault.search',
    description: '支持中英文多关键词语义匹配与包/分类/面数/宽高区间/LOD1 组合检索，返回相对路径、面数、AABB 与预览展板。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '中英文关键词（如 "大轮胎", "bunker", "核爆弹坑", "mech"）' },
        pack: { type: 'string', description: '资源包过滤（如 "team-heavy-weapons", "houdini-procedural"）' },
        category: { type: 'string', description: '分类过滤（weapon/vehicle/landmark/character/wall/roof/prop）' },
        maxTris: { type: 'number', description: '最大三角面数上限' },
        minWidth: { type: 'number', description: '最小宽度(m)' },
        maxWidth: { type: 'number', description: '最大宽度(m)' },
        minHeight: { type: 'number', description: '最小高度(m)' },
        maxHeight: { type: 'number', description: '最大高度(m)' },
        hasLod1: { type: 'boolean', description: '是否要求具备 LOD1 档位' },
        limit: { type: 'integer', description: '返回条数上限（默认 20，最大 100）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'assetvault.get_bounds',
    description: '按资产 ID 或文件名查询精确 AABB 宽/高/深、minY、pivot、Collider 摘要与 LOD 列表。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '资产 ID、文件名或相对路径' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'assetvault.list_ui_sprites',
    description: '按分组（frames/bars/buttons/slots/icons/decals）与关键词检索商业 HUD UI PNG 贴图及分辨率。',
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string', description: '分组名（frames/bars/buttons/slots/icons/decals）' },
        query: { type: 'string', description: '中英文关键词过滤' },
        pack: { type: 'string', description: 'UI 包过滤' },
        limit: { type: 'integer', description: '返回条数上限（默认 30，最大 200）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'assetvault.get_preview',
    description: '查询指定资源包、资产或关键词对应的高清展板与预览图相对路径（可直接供 read_file 看图选材）。',
    inputSchema: {
      type: 'object',
      properties: {
        pack: { type: 'string', description: '资源包名' },
        assetId: { type: 'string', description: '资产 ID 或文件名' },
        query: { type: 'string', description: '展板/预览图关键词' },
        limit: { type: 'integer', description: '返回条数上限（默认 20）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'assetvault.audit_glb',
    description: '对 SharedAssets 内指定相对路径 .glb 做毫秒级二进制健康审计（严禁路径穿越逃逸）。',
    inputSchema: {
      type: 'object',
      properties: {
        relativePath: { type: 'string', description: '相对 SharedAssets 根的 .glb 路径' },
      },
      required: ['relativePath'],
      additionalProperties: false,
    },
  },
  {
    name: 'assetvault.reload_index',
    description: '热刷新 SharedAssets 内存倒排索引（新产模型/清单写入后立即生效）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]);

function makeTextToolResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

function normalizeToolName(rawName) {
  if (typeof rawName !== 'string') return '';
  const trimmed = rawName.trim();
  return trimmed.startsWith('assetvault.') ? trimmed : `assetvault.${trimmed}`;
}

/**
 * 创建 AssetVault MCP 服务端实例（支持直接内存调用及标准 stdio 传输绑定）。
 * @param {{ vaultRoot?: string }} [options] - 可选资产库根目录。
 * @returns {object} MCP Server 实例。
 */
export function createAssetVaultMcpServer(options = {}) {
  const vaultRoot = resolveSharedAssetsRoot(options.vaultRoot);
  let cachedIndex = null;
  let indexPromise = null;

  async function ensureIndex() {
    if (cachedIndex) return cachedIndex;
    if (!indexPromise) {
      indexPromise = createAssetVaultIndex(vaultRoot)
        .then((index) => { cachedIndex = index; return index; })
        .catch((err) => { indexPromise = null; throw err; });
    }
    return indexPromise;
  }

  async function callTool(rawToolName, args = {}) {
    const toolName = normalizeToolName(rawToolName);
    const safeArgs = args && typeof args === 'object' ? args : {};
    try {
      if (toolName === 'assetvault.reload_index') {
        cachedIndex = await createAssetVaultIndex(vaultRoot);
        indexPromise = Promise.resolve(cachedIndex);
        return makeTextToolResult({
          reloaded: true,
          stats: queryVaultStats(cachedIndex),
        });
      }
      if (toolName === 'assetvault.audit_glb') {
        const rel = safeArgs.relativePath || safeArgs.path || '';
        const report = await auditGlbFile(vaultRoot, rel);
        return makeTextToolResult(report, !report.pass);
      }

      const index = await ensureIndex();
      switch (toolName) {
        case 'assetvault.stats':
          return makeTextToolResult(queryVaultStats(index));
        case 'assetvault.list_packs':
          return makeTextToolResult(queryVaultPacks(index));
        case 'assetvault.search':
          return makeTextToolResult(querySearchAssets(index, safeArgs));
        case 'assetvault.get_bounds': {
          const id = safeArgs.id || safeArgs.name || safeArgs.query || '';
          const res = queryAssetBounds(index, id);
          return makeTextToolResult(res, !res.found);
        }
        case 'assetvault.list_ui_sprites':
          return makeTextToolResult(queryUiSprites(index, safeArgs));
        case 'assetvault.get_preview':
          return makeTextToolResult(queryPreviews(index, safeArgs));
        default:
          return makeTextToolResult({ error: `未知工具: ${rawToolName}` }, true);
      }
    } catch (error) {
      return makeTextToolResult(
        {
          error: error.message || '工具执行失败',
          code: error.code || 'ERR_TOOL_EXECUTION',
        },
        true
      );
    }
  }

  async function handleJsonRpcMessage(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return {
        jsonrpc: '2.0',
        id: message?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
      };
    }

    const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
    const method = message.method;
    if (!hasId) {
      // JSON-RPC 2.0 通知（如 notifications/initialized）无需回包
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: ASSET_VAULT_SERVER_INFO,
          },
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id: message.id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id: message.id, result: { tools: ASSET_VAULT_TOOLS } };
      }
      if (method === 'tools/call') {
        const params = message.params || {};
        if (typeof params.name !== 'string' || !params.name.trim()) {
          return {
            jsonrpc: '2.0',
            id: message.id,
            error: { code: -32602, message: 'tools/call 缺少必需参数 params.name' },
          };
        }
        const toolResult = await callTool(params.name, params.arguments);
        return { jsonrpc: '2.0', id: message.id, result: toolResult };
      }
      return {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32603, message: error.message || 'Internal error' },
      };
    }
  }

  /**
   * 绑定标准输入/输出流，自动兼容 NDJSON 换行帧与 Content-Length 帧。
   * @param {NodeJS.ReadableStream} inputStream - 输入流（通常为 process.stdin）。
   * @param {NodeJS.WritableStream} outputStream - 输出流（通常为 process.stdout）。
   * @returns {{ detach: () => void }} 解绑句柄。
   */
  function attachStdio(inputStream, outputStream) {
    let buffer = Buffer.alloc(0);
    let queue = Promise.resolve();

    function writeFrame(obj, mode) {
      const jsonStr = JSON.stringify(obj);
      if (mode === 'content-length') {
        const bodyBuf = Buffer.from(jsonStr, 'utf8');
        outputStream.write(`Content-Length: ${bodyBuf.length}\r\n\r\n`);
        outputStream.write(bodyBuf);
      } else {
        outputStream.write(`${jsonStr}\n`);
      }
    }

    function enqueuePayload(rawJsonText, mode) {
      queue = queue.then(async () => {
        let parsed = null;
        try {
          parsed = JSON.parse(rawJsonText);
        } catch (parseErr) {
          writeFrame(
            { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${parseErr.message}` } },
            mode
          );
          return;
        }
        const reply = await handleJsonRpcMessage(parsed);
        if (reply !== null) writeFrame(reply, mode);
      });
    }

    function drainBuffer() {
      while (buffer.length > 0) {
        // 跳过前导空白与空行
        let start = 0;
        while (start < buffer.length && (buffer[start] === 0x20 || buffer[start] === 0x09 || buffer[start] === 0x0d || buffer[start] === 0x0a)) {
          start += 1;
        }
        if (start > 0) buffer = buffer.subarray(start);
        if (buffer.length === 0) break;

        // 判断是否为 Content-Length 帧
        const prefix = buffer.subarray(0, Math.min(32, buffer.length)).toString('ascii');
        if (/^Content-Length\s*:/i.test(prefix)) {
          const headerEnd = buffer.indexOf('\r\n\r\n');
          const altEnd = headerEnd === -1 ? buffer.indexOf('\n\n') : -1;
          const sepIndex = headerEnd !== -1 ? headerEnd : altEnd;
          const sepLen = headerEnd !== -1 ? 4 : 2;
          if (sepIndex === -1) break;
          const headerText = buffer.subarray(0, sepIndex).toString('ascii');
          const lenMatch = headerText.match(/Content-Length\s*:\s*(\d+)/i);
          if (!lenMatch) {
            buffer = buffer.subarray(sepIndex + sepLen);
            continue;
          }
          const contentLen = Number(lenMatch[1]);
          const frameEnd = sepIndex + sepLen + contentLen;
          if (buffer.length < frameEnd) break;
          const bodyText = buffer.subarray(sepIndex + sepLen, frameEnd).toString('utf8');
          buffer = buffer.subarray(frameEnd);
          enqueuePayload(bodyText, 'content-length');
        } else {
          // NDJSON 按换行切帧
          const nlIdx = buffer.indexOf(0x0a);
          if (nlIdx === -1) break;
          const lineText = buffer.subarray(0, nlIdx).toString('utf8').trim();
          buffer = buffer.subarray(nlIdx + 1);
          if (lineText) enqueuePayload(lineText, 'ndjson');
        }
      }
    }

    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      drainBuffer();
    };
    inputStream.on('data', onData);
    return {
      detach: () => inputStream.off('data', onData),
    };
  }

  return {
    vaultRoot,
    ensureIndex,
    callTool,
    handleJsonRpcMessage,
    attachStdio,
  };
}
