# -*- coding: utf-8 -*-
"""Shared Houdini (hou) tool implementations.

Used by:
  - houdini_mcp_server.py (hython stdio MCP adapter, headless session), and
  - houdini_gui_bridge.py (in-GUI HTTP bridge, executed on Houdini's main thread).
"""
from __future__ import print_function
import sys
import os
import traceback

import hou

try:
    string_types = (basestring,)
except NameError:
    string_types = (str,)


def _s(value):
    """Convert JSON unicode values to str for Houdini (Python 2 friendly)."""
    if isinstance(value, string_types):
        try:
            return value.encode("utf-8") if sys.version_info[0] < 3 and isinstance(value, unicode) else str(value)
        except Exception:
            return str(value)
    return value


def _jsonable(value):
    if value is None or isinstance(value, (bool, int)) or isinstance(value, float):
        try:
            if isinstance(value, float) and (value != value or value == float("inf") or value == float("-inf")):
                return str(value)
        except Exception:
            pass
        return value
    if hasattr(value, "__class__") and value.__class__.__name__ in ("long",):
        return int(value)
    if isinstance(value, string_types):
        return value
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if isinstance(value, dict):
        return dict((str(k), _jsonable(v)) for k, v in value.items())
    try:
        return [_jsonable(v) for v in value]
    except Exception:
        return str(value)


def _require_hou():
    if hou is None:
        raise RuntimeError("hou module unavailable")


def _node(path):
    _require_hou()
    n = hou.node(_s(path))
    if n is None:
        raise ValueError("node not found: " + str(path))
    return n


def _list_nodes(node, recursive=False, depth=1, out=None, max_nodes=500):
    if out is None:
        out = []
    if len(out) >= max_nodes:
        return out
    for child in node.children():
        if len(out) >= max_nodes:
            break
        out.append({
            "path": child.path(),
            "name": child.name(),
            "type": child.type().name(),
        })
        if recursive or depth > 1:
            _list_nodes(child, recursive, depth - 1 if not recursive else 1, out, max_nodes)
    return out


def tool_health(args):
    _require_hou()
    try:
        obj = hou.node("/obj")
        out = hou.node("/out")
    except Exception:
        obj = None
        out = None
    return {
        "ok": True,
        "houdini": hou.applicationVersionString(),
        "python": sys.version.split()[0],
        "hfs": hou.getenv("HFS") or os.environ.get("HFS", ""),
        "hip": hou.hipFile.path(),
        "hipName": hou.hipFile.name(),
        "hasObj": obj is not None,
        "hasOut": out is not None,
    }


def tool_scene_new(args):
    _require_hou()
    hou.hipFile.clear(suppress_save_prompt=True)
    return {"ok": True, "hip": hou.hipFile.path(), "hipName": hou.hipFile.name()}


def tool_file_open(args):
    _require_hou()
    path = _s(args.get("path", ""))
    if not path:
        return {"ok": False, "error": "path is required"}
    try:
        hou.hipFile.load(path, suppress_save_prompt=True, ignore_load_warnings=True)
    except TypeError:
        hou.hipFile.load(path)
    return {"ok": True, "path": path, "hip": hou.hipFile.path(), "hipName": hou.hipFile.name()}


def tool_file_save(args):
    _require_hou()
    path = _s(args.get("path", ""))
    if path:
        hou.hipFile.save(path)
    else:
        hou.hipFile.save()
    return {"ok": True, "path": hou.hipFile.path(), "hipName": hou.hipFile.name(), "exists": os.path.exists(_s(hou.hipFile.path()))}


def tool_node_list(args):
    _require_hou()
    parent = _node(args.get("parent", "/obj"))
    recursive = bool(args.get("recursive", False))
    depth = int(args.get("depth", 1))
    nodes = _list_nodes(parent, recursive=recursive, depth=depth)
    return {"ok": True, "parent": parent.path(), "count": len(nodes), "nodes": nodes}


def tool_node_create(args):
    _require_hou()
    parent = _node(args.get("parent", "/obj"))
    node_type = _s(args.get("type", ""))
    if not node_type:
        return {"ok": False, "error": "type is required"}
    name = _s(args.get("name", ""))
    node = parent.createNode(node_type, name if name else None)
    return {"ok": True, "node": {"path": node.path(), "name": node.name(), "type": node.type().name()}}


def tool_node_delete(args):
    _require_hou()
    n = _node(args.get("path", ""))
    if n.path() in ("/", "/obj", "/out", "/mat", "/shop", "/ch"):
        return {"ok": False, "error": "refusing to delete built-in root: " + n.path()}
    path = n.path()
    n.destroy()
    return {"ok": True, "deleted": path}


def tool_node_connect(args):
    _require_hou()
    src = _node(args.get("from", ""))
    dst = _node(args.get("to", ""))
    input_index = int(args.get("inputIndex", 0))
    output_index = int(args.get("outputIndex", 0))
    dst.setInput(input_index, src, output_index)
    return {"ok": True, "from": src.path(), "to": dst.path(), "inputIndex": input_index, "outputIndex": output_index}


def tool_node_disconnect(args):
    _require_hou()
    dst = _node(args.get("path", ""))
    input_index = int(args.get("inputIndex", 0))
    dst.setInput(input_index, None)
    return {"ok": True, "path": dst.path(), "inputIndex": input_index}


def tool_node_rename(args):
    _require_hou()
    n = _node(args.get("path", ""))
    new_name = _s(args.get("name", ""))
    if not new_name:
        return {"ok": False, "error": "name is required"}
    if "/" in new_name:
        return {"ok": False, "error": "name must not contain '/'"}
    old_path = n.path()
    n.setName(new_name)
    return {"ok": True, "oldPath": old_path, "path": n.path(), "name": n.name()}


def tool_node_flags(args):
    _require_hou()
    n = _node(args.get("path", ""))
    mapping = {
        "bypass": "Bypass",
        "display": "Display",
        "render": "Render",
        "template": "Template",
        "lock": "Lock",
        "select": "Selectable",
    }
    changed = []
    for key, attr in mapping.items():
        if key not in args or args.get(key) is None:
            continue
        flag = getattr(hou.nodeFlag, attr, None)
        if flag is None:
            continue
        n.setGenericFlag(flag, bool(args.get(key)))
        changed.append(key)
    flags = {}
    for key, attr in mapping.items():
        flag = getattr(hou.nodeFlag, attr, None)
        if flag is not None:
            try:
                flags[key] = bool(n.isGenericFlagSet(flag))
            except Exception:
                flags[key] = None
    return {"ok": True, "path": n.path(), "changed": changed, "flags": flags}


def tool_node_list_types(args):
    _require_hou()
    category_name = _s(args.get("category", "")).lower()
    search = _s(args.get("search", "")).lower()
    limit = max(1, min(int(args.get("limit", 100)), 1000))
    cats = hou.nodeTypeCategories()
    out = []
    truncated = False
    for cat_name in sorted(cats.keys()):
        cat = cats[cat_name]
        if category_name and category_name not in cat_name.lower():
            continue
        try:
            ntypes = cat.nodeTypes()
        except Exception:
            continue
        for type_name in sorted(ntypes.keys()):
            if search and search not in type_name.lower():
                continue
            if len(out) >= limit:
                truncated = True
                break
            nt = ntypes[type_name]
            item = {"name": type_name, "category": cat_name}
            try:
                item["description"] = nt.description()
            except Exception:
                pass
            out.append(item)
        if truncated:
            break
    return {"ok": True, "count": len(out), "truncated": truncated, "types": out}


def tool_node_info(args):
    _require_hou()
    n = _node(args.get("path", ""))
    inputs = []
    for i, inp in enumerate(n.inputs()):
        inputs.append({"index": i, "path": inp.path() if inp is not None else None})
    outputs = [{"index": i, "path": out.path()} for i, out in enumerate(n.outputs())]
    info = {
        "ok": True,
        "path": n.path(),
        "name": n.name(),
        "type": n.type().name(),
        "inputs": inputs,
        "outputs": outputs,
        "errors": n.errors(),
        "warnings": n.warnings(),
    }
    try:
        info["displayFlag"] = bool(n.isDisplayFlagSet())
    except Exception:
        pass
    return info


def tool_parm_list(args):
    _require_hou()
    n = _node(args.get("path", ""))
    contains = str(args.get("nameContains", "")).lower()
    limit = int(args.get("limit", 200))
    out = []
    for p in n.parms():
        if contains and contains not in p.name().lower():
            continue
        try:
            val = p.eval()
        except Exception as e:
            val = "<eval error: " + str(e) + ">"
        out.append({
            "name": p.name(),
            "label": p.parmTemplate().label() if p.parmTemplate() else "",
            "value": _jsonable(val),
        })
        if len(out) >= limit:
            break
    return {"ok": True, "path": n.path(), "count": len(out), "parms": out}


def tool_parm_get(args):
    _require_hou()
    n = _node(args.get("path", ""))
    name = _s(args.get("name", ""))
    if not name:
        return {"ok": False, "error": "name is required"}
    p = n.parm(name)
    if p is not None:
        return {"ok": True, "path": n.path(), "name": name, "value": _jsonable(p.eval())}
    pt = n.parmTuple(name)
    if pt is not None:
        return {"ok": True, "path": n.path(), "name": name, "value": _jsonable(pt.eval())}
    return {"ok": False, "error": "parameter not found: " + name}


def tool_parm_set(args):
    _require_hou()
    n = _node(args.get("path", ""))
    name = _s(args.get("name", ""))
    value = args.get("value")
    if not name:
        return {"ok": False, "error": "name is required"}
    p = n.parm(name)
    if p is not None:
        if isinstance(value, (list, tuple)):
            pt = n.parmTuple(name)
            if pt is not None:
                pt.set(tuple(value))
            else:
                p.set(tuple(value))
        else:
            p.set(value)
        return {"ok": True, "path": n.path(), "name": name, "value": _jsonable(p.eval())}
    pt = n.parmTuple(name)
    if pt is not None:
        vals = tuple(value) if isinstance(value, (list, tuple)) else (value,)
        pt.set(vals)
        return {"ok": True, "path": n.path(), "name": name, "value": _jsonable(pt.eval())}
    return {"ok": False, "error": "parameter not found: " + name}


def tool_node_cook(args):
    _require_hou()
    n = _node(args.get("path", ""))
    try:
        n.cook(force=True)
    except Exception:
        pass
    return {"ok": True, "path": n.path(), "errors": n.errors(), "warnings": n.warnings()}


def tool_geometry_info(args):
    _require_hou()
    n = _node(args.get("path", ""))
    try:
        n.cook(force=True)
    except Exception:
        pass
    geo = n.geometry()
    if geo is None:
        return {"ok": False, "error": "node has no geometry: " + n.path()}
    bb = geo.boundingBox()
    try:
        vertex_count = sum(len(pr.vertices()) for pr in geo.prims())
    except Exception:
        vertex_count = 0
    out = {
        "ok": True,
        "path": n.path(),
        "pointCount": len(geo.points()),
        "primCount": len(geo.prims()),
        "vertexCount": vertex_count,
        "boundingBox": {"min": [bb.minvec().x(), bb.minvec().y(), bb.minvec().z()], "max": [bb.maxvec().x(), bb.maxvec().y(), bb.maxvec().z()]},
        "pointAttributes": [a.name() for a in geo.pointAttribs()],
        "primAttributes": [a.name() for a in geo.primAttribs()],
    }
    return out


def tool_geometry_points(args):
    _require_hou()
    n = _node(args.get("path", ""))
    try:
        n.cook(force=True)
    except Exception:
        pass
    geo = n.geometry()
    if geo is None:
        return {"ok": False, "error": "node has no geometry: " + n.path()}
    points = geo.points()
    offset = int(args.get("offset", 0))
    limit = int(args.get("limit", 100))
    out = []
    for pt in points[offset:offset + limit]:
        pos = pt.position()
        out.append([pos.x(), pos.y(), pos.z()])
    return {"ok": True, "path": n.path(), "total": len(points), "offset": offset, "points": out}


def tool_geometry_prims(args):
    _require_hou()
    n = _node(args.get("path", ""))
    try:
        n.cook(force=True)
    except Exception:
        pass
    geo = n.geometry()
    if geo is None:
        return {"ok": False, "error": "node has no geometry: " + n.path()}
    prims = geo.prims()
    offset = max(0, int(args.get("offset", 0)))
    limit = max(1, min(int(args.get("limit", 100)), 1000))
    out = []
    for i, prim in enumerate(prims[offset:offset + limit], start=offset):
        item = {"index": i, "vertices": len(prim.vertices())}
        try:
            item["type"] = str(prim.type())
        except Exception:
            pass
        try:
            item["closed"] = bool(prim.isClosed())
        except Exception:
            pass
        out.append(item)
    return {"ok": True, "path": n.path(), "total": len(prims), "offset": offset, "prims": out}


def tool_execute_python(args):
    _require_hou()
    code = args.get("code", "")
    if not isinstance(code, string_types):
        return {"ok": False, "error": "code must be a string"}
    code = _s(code)
    old_out, old_err = sys.stdout, sys.stderr
    try:
        from StringIO import StringIO as Buf
    except ImportError:
        from io import StringIO as Buf
    buf_out, buf_err = Buf(), Buf()
    sys.stdout, sys.stderr = buf_out, buf_err
    g = {"hou": hou, "__name__": "__main__"}
    try:
        exec(compile(code, "<houdini_exec>", "exec"), g, g)
    except Exception:
        tb = traceback.format_exc()
        sys.stdout, sys.stderr = old_out, old_err
        return {"ok": False, "error": tb, "stdout": buf_out.getvalue(), "stderr": buf_err.getvalue()}
    finally:
        sys.stdout, sys.stderr = old_out, old_err
    return {
        "ok": True,
        "stdout": buf_out.getvalue(),
        "stderr": buf_err.getvalue(),
        "result": _jsonable(g.get("result")),
    }


# (name, description, properties, required, kind)
TOOLS = [
    ("health", "Read Houdini version/Python/hip info.", {}, [], "readOnly"),
    ("scene.new", "Clear current hip and start a new empty scene.", {}, [], "write"),
    ("file.open", "Open a .hip file.", {"path": {"type": "string"}}, ["path"], "write"),
    ("file.save", "Save current hip (optionally to a path).", {"path": {"type": "string"}}, [], "write"),
    ("node.list", "List child nodes under a parent path.", {"parent": {"type": "string"}, "recursive": {"type": "boolean"}, "depth": {"type": "integer"}}, [], "readOnly"),
    ("node.create", "Create a node under a parent.", {"parent": {"type": "string"}, "type": {"type": "string"}, "name": {"type": "string"}}, ["type"], "write"),
    ("node.delete", "Delete a node.", {"path": {"type": "string"}}, ["path"], "write"),
    ("node.connect", "Connect output of one node to input of another.", {"from": {"type": "string"}, "to": {"type": "string"}, "inputIndex": {"type": "integer"}, "outputIndex": {"type": "integer"}}, ["from", "to"], "write"),
    ("node.disconnect", "Disconnect an input.", {"path": {"type": "string"}, "inputIndex": {"type": "integer"}}, ["path"], "write"),
    ("node.info", "Node type, inputs/outputs, errors and warnings.", {"path": {"type": "string"}}, ["path"], "readOnly"),
    ("node.rename", "Rename a node (keeps its parent).", {"path": {"type": "string"}, "name": {"type": "string"}}, ["path", "name"], "write"),
    ("node.flags", "Set/get node flags (bypass/display/render/template/lock/selectable).", {"path": {"type": "string"}, "bypass": {"type": "boolean"}, "display": {"type": "boolean"}, "render": {"type": "boolean"}, "template": {"type": "boolean"}, "lock": {"type": "boolean"}, "select": {"type": "boolean"}}, ["path"], "write"),
    ("node.list_types", "Discover installed Houdini node types by category and keyword.", {"category": {"type": "string"}, "search": {"type": "string"}, "limit": {"type": "integer"}}, [], "readOnly"),
    ("parm.list", "List parameters of a node.", {"path": {"type": "string"}, "nameContains": {"type": "string"}, "limit": {"type": "integer"}}, ["path"], "readOnly"),
    ("parm.get", "Get a parameter value.", {"path": {"type": "string"}, "name": {"type": "string"}}, ["path", "name"], "readOnly"),
    ("parm.set", "Set a parameter value.", {"path": {"type": "string"}, "name": {"type": "string"}, "value": {}}, ["path", "name", "value"], "write"),
    ("node.cook", "Cook a node and return errors/warnings.", {"path": {"type": "string"}}, ["path"], "write"),
    ("geometry.info", "Geometry counts, bounds and attributes.", {"path": {"type": "string"}}, ["path"], "readOnly"),
    ("geometry.points", "Point positions (offset/limit).", {"path": {"type": "string"}, "offset": {"type": "integer"}, "limit": {"type": "integer"}}, ["path"], "readOnly"),
    ("geometry.prims", "Primitive summary (type/vertices/closed), paginated.", {"path": {"type": "string"}, "offset": {"type": "integer"}, "limit": {"type": "integer"}}, ["path"], "readOnly"),
    ("execute_python", "Execute arbitrary Python in the Houdini session (requires evalEnabled).", {"code": {"type": "string"}}, ["code"], "write"),
]

TOOL_FUNCS = {
    "health": tool_health,
    "scene.new": tool_scene_new,
    "file.open": tool_file_open,
    "file.save": tool_file_save,
    "node.list": tool_node_list,
    "node.create": tool_node_create,
    "node.delete": tool_node_delete,
    "node.connect": tool_node_connect,
    "node.disconnect": tool_node_disconnect,
    "node.info": tool_node_info,
    "node.rename": tool_node_rename,
    "node.flags": tool_node_flags,
    "node.list_types": tool_node_list_types,
    "parm.list": tool_parm_list,
    "parm.get": tool_parm_get,
    "parm.set": tool_parm_set,
    "node.cook": tool_node_cook,
    "geometry.info": tool_geometry_info,
    "geometry.points": tool_geometry_points,
    "geometry.prims": tool_geometry_prims,
    "execute_python": tool_execute_python,
}


def call_tool(name, args):
    fn = TOOL_FUNCS.get(name)
    if fn is None:
        raise ValueError("unknown tool: " + str(name))
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise ValueError("arguments must be an object")
    return fn(args)
