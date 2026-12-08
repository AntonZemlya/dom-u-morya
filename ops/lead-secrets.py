#!/usr/bin/env python3
"""Read keys on the Mac and pass them to a verified Jino SSH session over stdin."""
import argparse
import base64
import getpass
import json
from pathlib import Path
import shlex
import subprocess
import sys
import warnings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", choices=["dom-u-morya", "sadovye-kvartaly", "zhk-u"])
    parser.add_argument("kind", choices=["telegram", "captcha"])
    parser.add_argument("--install", action="store_true", help="Save encrypted settings after the separate production GO")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        parser.exit(2, "Запустите в терминале с интерактивным вводом.\n")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        if args.kind == "telegram":
            values = {
                "bot_username": input("Имя пользователя бота из BotFather (без @): ").strip(),
                "chat_id": input("chat_id от владельца: ").strip(),
                "bot_token": getpass.getpass("Новый токен Telegram: ").strip(),
            }
        else:
            values = {
                "site_key": input("Клиентский ключ SmartCaptcha: ").strip(),
                "server_key": getpass.getpass("Серверный ключ SmartCaptcha: ").strip(),
            }
    root = Path(__file__).resolve().parents[1]
    core = (root / "api/lead-delivery.php").read_text()
    remote = (root / "ops/lead-secrets-remote.php").read_text()
    core = core.removeprefix("<?php").replace("declare(strict_types=1);", "", 1)
    remote = remote.removeprefix("<?php").replace("declare(strict_types=1);", "", 1)
    # Program text contains paths and code only. Secret values travel over SSH stdin.
    program = "namespace { eval(base64_decode('" + base64.b64encode(core.encode()).decode() + "')); } namespace {" + remote + "}"
    command = shlex.join(["php8.4", "-d", "display_errors=0", "-d", "log_errors=0", "-r", program])
    request = json.dumps({"site": args.site, "kind": args.kind, "action": "install" if args.install else "check", "values": values})
    return subprocess.run(
        ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
         "rehab-profi-jino", command],
        input=request, text=True, check=False,
    ).returncode


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        raise SystemExit("Ввод прерван. Настройки не изменены.")
