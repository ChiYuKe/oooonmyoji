"""Standalone stdio server for Python script authoring."""

import argparse
from pathlib import Path

from mcp.server import MCPServer

from .approval import CHANNEL_AUTO, CHANNELS, MODE_ASK, MODES, ApprovalBroker
from .script_tools import GUIDE, register_script_tools


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, default=Path(__file__).resolve().parents[3])
    parser.add_argument("--approval", choices=MODES, default=MODE_ASK)
    parser.add_argument("--approval-channel", choices=CHANNELS, default=CHANNEL_AUTO)
    args = parser.parse_args()
    broker = ApprovalBroker(project_root=args.project_root, mode=args.approval, channel=args.approval_channel)
    server = MCPServer("autoflow-python", instructions=GUIDE)
    register_script_tools(server, lambda: broker)
    server.run()


if __name__ == "__main__":
    main()
