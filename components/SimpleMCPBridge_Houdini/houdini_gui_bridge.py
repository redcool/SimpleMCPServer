# -*- coding: utf-8 -*-
"""In-Houdini GUI HTTP bridge.

Started by pythonrc.py inside the Houdini GUI's embedded Python. Listens on
127.0.0.1:28111 and forwards tool calls to houdini_tools on the main thread via
hdefereval.executeInMainThreadWithResult. The stdio MCP adapter
(houdini_mcp_server.py) auto-detects this bridge and routes `target=auto` calls
here while Houdini GUI is open.
"""
from __future__ import print_function
import sys
import os
import json
import traceback
import threading

COMPONENT_DIR = os.path.dirname(os.path.abspath(__file__))
if COMPONENT_DIR not in sys.path:
    sys.path.insert(0, COMPONENT_DIR)

import houdini_tools
import hdefereval

try:
    from http.server import BaseHTTPRequestHandler, HTTPServer
except Exception:
    from BaseHTTPServer import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("HOUDINI_GUI_BRIDGE_PORT", "28111"))
LOG_PATH = os.path.join(COMPONENT_DIR, "houdini_gui_bridge.log")
_server = None


def _log(msg):
    try:
        with open(LOG_PATH, "a") as f:
            f.write(str(msg) + "\n")
    except Exception:
        pass


def _run_tool(tool, args):
    return houdini_tools.call_tool(tool, args)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        try:
            _log("http: " + (fmt % args))
        except Exception:
            pass

    def _send_json(self, obj, status=200):
        data = json.dumps(obj, ensure_ascii=True)
        if sys.version_info[0] >= 3:
            data = data.encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception:
            pass

    def do_GET(self):
        if self.path.startswith("/health"):
            try:
                res = hdefereval.executeInMainThreadWithResult(_run_tool, "health", {})
                self._send_json({"ok": True, "mode": "gui", "pid": os.getpid(), "houdini": res})
            except Exception:
                self._send_json({"ok": False, "error": traceback.format_exc()})
        else:
            self._send_json({"ok": False, "error": "not found"}, 404)

    def do_POST(self):
        if not self.path.startswith("/call"):
            self._send_json({"ok": False, "error": "not found"}, 404)
            return
        try:
            n = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(n)
            if sys.version_info[0] >= 3 and isinstance(body, bytes):
                body = body.decode("utf-8")
            req = json.loads(body)
            tool = req.get("tool")
            args = req.get("args") or {}
            if not tool:
                self._send_json({"ok": False, "error": "tool is required"})
                return
            res = hdefereval.executeInMainThreadWithResult(_run_tool, tool, args)
            self._send_json({"ok": True, "result": res})
        except Exception:
            self._send_json({"ok": False, "error": traceback.format_exc()})


def start_bridge():
    global _server
    if _server is not None:
        return _server
    try:
        _server = HTTPServer(("127.0.0.1", PORT), Handler)
    except Exception:
        _log("start_bridge bind error on port " + str(PORT) + ":\n" + traceback.format_exc())
        raise
    t = threading.Thread(target=_server.serve_forever)
    t.daemon = True
    t.start()
    _log("GUI bridge listening on 127.0.0.1:" + str(PORT) + " pid=" + str(os.getpid()))
    return _server
