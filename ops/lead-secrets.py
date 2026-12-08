#!/usr/bin/env python3
"""Check bot credentials on the Mac and install keys over verified SSH after GO."""
import argparse
import base64
import getpass
import json
from pathlib import Path
import re
import shlex
import stat
import subprocess
import sys
import warnings


def telegram_profile(path):
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
            raise ValueError()
        profile = json.loads(path.read_text())
        bot = profile["bot_username"]
        chat = profile["chat_id"]
        if not re.fullmatch(r"[A-Za-z0-9_]{5,32}", bot) or not re.fullmatch(r"-[0-9]{1,16}", chat):
            raise ValueError()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit("Локальный профиль Telegram отсутствует или неверно настроен. См. инструкцию LEAD-PROTECTION.md.")
    return {"bot_username": bot, "chat_id": chat}


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", nargs="?", default="dom-u-morya", choices=["dom-u-morya", "sadovye-kvartaly", "zhk-u"])
    parser.add_argument("kind", nargs="?", default="telegram", choices=["telegram", "captcha"])
    parser.add_argument("--telegram-profile", type=Path, default=root.parent / ".lead-telegram-owner.json",
                        help="Private local JSON with the Telegram bot username and chat ID")
    parser.add_argument("--via-jino", action="store_true", help="Run the read-only Telegram check from Jino")
    parser.add_argument("--install", action="store_true", help="Save encrypted settings after the separate production GO")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        parser.exit(2, "Запустите в терминале с интерактивным вводом.\n")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        if args.kind == "telegram":
            values = telegram_profile(args.telegram_profile)
            token = getpass.getpass("Токен бота из @BotFather: ").strip()
            if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
                parser.exit(2, "Скопируйте из @BotFather токен целиком, включая двоеточие.\n")
            values["bot_token"] = token
        else:
            values = {
                "site_key": input("Клиентский ключ SmartCaptcha: ").strip(),
                "server_key": getpass.getpass("Серверный ключ SmartCaptcha: ").strip(),
            }
    core = (root / "api/lead-delivery.php").read_text()
    remote = (root / "ops/lead-secrets-remote.php").read_text()
    core = core.removeprefix("<?php").replace("declare(strict_types=1);", "", 1)
    remote = remote.removeprefix("<?php").replace("declare(strict_types=1);", "", 1)
    # Program text contains paths and code only. Secret values travel over SSH stdin.
    program = "namespace { eval(base64_decode('" + base64.b64encode(core.encode()).decode() + "')); } namespace {" + remote + "}"
    php_args = ["-d", "display_errors=0", "-d", "log_errors=0", "-r", program]
    use_jino = args.install or args.via_jino or args.kind == "captcha"
    command = ["php", *php_args]
    if use_jino:
        command = [
            "ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=10",
            "rehab-profi-jino", shlex.join(["php8.4", *php_args]),
        ]
    request = json.dumps({"site": args.site, "kind": args.kind, "action": "install" if args.install else "check", "values": values})
    return subprocess.run(
        command,
        input=request, text=True, check=False,
    ).returncode


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        raise SystemExit("Ввод прерван. Настройки не изменены.")
    except FileNotFoundError:
        raise SystemExit("Для проверки требуется команда php или ssh.")
