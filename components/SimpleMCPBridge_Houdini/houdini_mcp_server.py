# -*- coding: utf-8 -*-
"""Houdini MCP stdio adapter (run with hython).

Routing (per call; optional `target` arg):
  auto     - use the in-GUI HTTP bridge (default http://127.0.0.1:28111) when
             reachable, otherwise use this hython process's headless hou session.
  gui      - force the in-GUI bridge (error if Houdini GUI bridge is not running).
  headless - force the local hython (no GUI) session.

Set HOUDINI_MCP_GUI_URL or pass `--gui-url http://127.0.0.1:PORT` to change the
GUI bridge address. Only JSON-RPC lines go to stdout; noise goes to stderr.
"""
from __future__ import print_function
import sys
import os
import json
import traceback
import socket

try:
    _OUT = sys.stdout
    sys.stdout = sys.stderr
except Exception:
    _OUT = sys.stdout

try:
    import houdini_tools
    _IMPORT_ERROR = None
except Exception:
    houdini_tools = None
    _IMPORT_ERROR = traceback.format_exc()

try:
    from urllib.request import Request, urlopen
    from urllib.error import URLError, HTTPError
except ImportError:
    from urllib2 import Request, urlopen, URLError, HTTPError

VERSION = "1.1.0"
SERVER_NAME = "houdini-mcp"
GUI_URL = os.environ.get("HOUDINI_MCP_GUI_URL", "http://127.0.0.1:28111").rstrip("/")
_args = sys.argv[1:]
for _i, _a in enumerate(_args):
    if _a == "--gui-url" and _i + 1 < len(_args):
        GUI_URL = _args[_i + 1].rstrip("/")
    elif _a.startswith("--gui-url="):
        GUI_URL = _a.split("=", 1)[1].rstrip("/")


class GuiUnavailable(Exception):
    pass


def _result(obj):
    return {"content": [{"type": "text", "text": json.dumps(houdini_tools._jsonable(obj), ensure_ascii=True)}]}


def _error(message):
    return {"content": [{"type": "text", "text": str(message)}], "isError": True}


def _gui_call(tool, args, timeout=180):
    payload = json.dumps({"tool": tool, "args": args}, ensure_ascii=True)
    if sys.version_info[0] >= 3:
        payload = payload.encode("utf-8")
    req = Request(GUI_URL + "/call", data=payload, headers={"Content-Type": "application/json"})
    try:
        resp = urlopen(req, timeout=timeout)
        raw = resp.read()
    except HTTPError as e:
        try:
            body = e.read()
        except Exception:
            body = ""
        raise RuntimeError("Houdini GUI bridge HTTP error %s: %s" % (getattr(e, "code", "?"), body))
    except (URLError, socket.error) as e:
        raise GuiUnavailable(str(e))
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    data = json.loads(raw)
    if not data.get("ok"):
        raise RuntimeError(data.get("error", "Houdini GUI bridge error"))
    return data.get("result")


def _call_tool(name, raw_args):
    if houdini_tools is None:
        return _error("Houdini tools unavailable: " + str(_IMPORT_ERROR))
    args = dict(raw_args or {})
    target = args.pop("target", "auto") or "auto"
    if target not in ("auto", "gui", "headless"):
        return _error("invalid target: " + str(target) + " (use auto/gui/headless)")
    if target in ("auto", "gui"):
        try:
            res = _gui_call(name, args)
            return _result(res)
        except GuiUnavailable as e:
            if target == "gui":
                return _error("Houdini GUI bridge unavailable at " + GUI_URL + ": " + str(e))
            # auto: fall through to local headless hython session
        except Exception:
            return _error(traceback.format_exc())
    try:
        res = houdini_tools.call_tool(name, args)
        return _result(res)
    except Exception:
        return _error(traceback.format_exc())


def _tools_list():
    out = []
    if houdini_tools is None:
        return out
    for name, desc, props, required, kind in houdini_tools.TOOLS:
        p = dict(props)
        p["target"] = {
            "type": "string",
            "enum": ["auto", "gui", "headless"],
            "description": "auto (default): GUI bridge if Houdini GUI is open, else headless hython; gui/headless to force.",
        }
        schema = {"type": "object", "properties": p}
        if required:
            schema["required"] = list(required)
        out.append({
            "name": name,
            "description": desc,
            "inputSchema": schema,
            "annotations": {"readOnlyHint": kind == "readOnly"},
        })
    return out


def _send(obj):
    try:
        data = json.dumps(obj, ensure_ascii=True)
        if isinstance(data, bytes):
            data = data.decode("ascii")
        _OUT.write(data + "\n")
        _OUT.flush()
    except Exception:
        try:
            sys.stderr.write("send error: " + traceback.format_exc() + "\n")
        except Exception:
            pass


def _handle(msg):
    method = msg.get("method")
    mid = msg.get("id")
    params = msg.get("params") or {}
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": mid, "result": {
            "protocolVersion": params.get("protocolVersion") or "2025-06-18",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": SERVER_NAME, "version": VERSION},
        }}
    if method in ("notifications/initialized", "notifications/cancelled"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": mid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": mid, "result": {"tools": _tools_list()}}
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        if name not in (houdini_tools.TOOL_FUNCS if houdini_tools is not None else {}):
            return {"jsonrpc": "2.0", "id": mid, "result": _error("unknown tool: " + str(name))}
        return {"jsonrpc": "2.0", "id": mid, "result": _call_tool(name, args)}
    if mid is not None:
        return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found: " + str(method)}}
    return None


def main():
    while True:
        try:
            line = sys.stdin.readline()
        except KeyboardInterrupt:
            break
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        resp = _handle(msg)
        if resp is not None:
            _send(resp)


if __name__ == "__main__":
    main()
