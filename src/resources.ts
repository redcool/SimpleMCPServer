// ── MCP resources：把核心工作流文档暴露给 agent ──
// 只从仓库内固定的文档白名单读取，不接受任意路径。

import { existsSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

interface ResourceDef {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  file: string;
}

const RESOURCES: ResourceDef[] = [
  {
    uri: 'simplemcp://docs/agent-workflows',
    name: 'Agent 工作流入口',
    description: '常用工作流与工具选择提示：状态、Unity/Godot、Blender、Unreal、记忆与常见错误。',
    mimeType: 'text/markdown',
    file: 'docs/agent-workflows.md',
  },
  {
    uri: 'simplemcp://docs/projects-bridge-guide',
    name: 'projects.json 与 Bridge 安装指南',
    description: '各引擎 Bridge 的检查与安装步骤。',
    mimeType: 'text/markdown',
    file: 'docs/projects-bridge-guide.md',
  },
  {
    uri: 'simplemcp://docs/blender-mcp-template-tools',
    name: 'Blender 模板工具',
    description: 'Blender curated 工具参数与工作流。',
    mimeType: 'text/markdown',
    file: 'docs/blender-mcp-template-tools.md',
  },
  {
    uri: 'simplemcp://docs/unreal-fracture-pipeline',
    name: 'Unreal 破碎流水线',
    description: 'Unreal 破碎导出与跨引擎静态物理闭环说明。',
    mimeType: 'text/markdown',
    file: 'docs/unreal-fracture-pipeline.md',
  },
  {
    uri: 'simplemcp://docs/configuration',
    name: '配置与安全',
    description: 'config.json 字段、访问控制、门控与限制。',
    mimeType: 'text/markdown',
    file: 'docs/configuration.md',
  },
  {
    uri: 'simplemcp://docs/frame-pilot',
    name: '帧级游玩架构（Frame Pilot）',
    description: 'Skydive 式低延迟游玩：每帧快照、虚拟硬件输入、反应层与思考层分工、已知限制。',
    mimeType: 'text/markdown',
    file: 'docs/frame-pilot.md',
  },
];

export function listResourceDefinitions(): Array<{ uri: string; name: string; description: string; mimeType: string }> {
  return RESOURCES.map(({ uri, name, description, mimeType }) => ({ uri, name, description, mimeType }));
}

export function readResourceText(uri: string): { uri: string; mimeType: string; text: string } {
  const def = RESOURCES.find((r) => r.uri === uri);
  if (!def) throw new Error('Unknown resource uri: ' + uri);
  const filePath = join(REPO_ROOT, def.file);
  if (!existsSync(filePath)) throw new Error('Resource file missing: ' + def.file);
  return { uri: def.uri, mimeType: def.mimeType, text: readFileSync(filePath, 'utf8') };
}
