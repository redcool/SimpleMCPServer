# -*- coding: utf-8 -*-
# Houdini startup hook (installed as <HOUDINI_USER_PREF_DIR>/scripts/456.py).
# Starts the SimpleMCPBridge Houdini GUI HTTP bridge when a hip is loaded in the GUI.
# hython/headless also loads 456.py in some setups, so skip non-GUI sessions.
import sys
import os
import traceback

_BRIDGE_DIR = r"H:\ai_works\SimpleMcpServer\components\SimpleMCPBridge_Houdini"
try:
    import hou
    _ui_available = bool(getattr(hou, "isUIAvailable", lambda: False)())
except Exception:
    _ui_available = False

if _ui_available:
    try:
        if _BRIDGE_DIR not in sys.path:
            sys.path.insert(0, _BRIDGE_DIR)
        import houdini_gui_bridge
        houdini_gui_bridge.start_bridge()
    except Exception:
        try:
            with open(os.path.join(_BRIDGE_DIR, "houdini_pythonrc_error.log"), "a") as f:
                f.write(traceback.format_exc() + "\n")
        except Exception:
            pass
