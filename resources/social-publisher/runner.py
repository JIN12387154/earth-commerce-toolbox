"""JSON-lines adapter for the toolbox's per-account social-auto-upload worker."""

import asyncio
import json
import os
import re
import subprocess
import sys
import threading
import uuid
from pathlib import Path

# Python runs in isolated mode; only this bundled directory provides our first-party modules.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from playwright.async_api import async_playwright
from sites import (
    ENTRY,
    MANAGE,
    EDITOR_NAMES,
    Rejected,
    nickname,
    prepare,
    submit,
    wait_session,
)

RUNTIME = Path(sys.executable).resolve().parent.parent
BILIUP = RUNTIME / "biliup.exe"


def emit(**event):
    print(json.dumps(event, ensure_ascii=True), flush=True)


def progress(message):
    emit(type="progress", message=message)


def binding(root):
    try:
        data = json.loads((root / "active.json").read_text(encoding="utf-8"))
        uuid.UUID(data["id"])
        if "/" in data["id"] or "\\" in data["id"]:
            raise ValueError()
        return data
    except (FileNotFoundError, ValueError, KeyError, TypeError):
        return None


def activate(root, data):
    tmp = root / (data["id"] + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    tmp.replace(root / "active.json")


def validate(job, platform):
    title = job["title"]
    if not title.strip() or not Path(job["video"]).is_file():
        raise ValueError("请检查标题和本机视频。")
    if job.get("cover") and not Path(job["cover"]).is_file():
        raise ValueError("所选封面已移动，请重新选择。")
    if platform == "douyin" and (len(title) > 30 or len(job["body"]) > 1000):
        raise ValueError("请在抖音设置将标题缩至 30 字以内、正文缩至 1000 字以内。")
    if platform == "xiaohongshu" and len(title) > 20:
        raise ValueError("请在小红书设置将标题缩至 20 字以内。")
    if platform == "weixin" and not 6 <= len(title) <= 16:
        raise ValueError("请在视频号设置填写 6 至 16 字的短标题。")
    if platform == "bilibili":
        if not re.fullmatch(r"[1-9]\d{0,5}", str(job.get("tid", ""))):
            raise ValueError("请在 B 站设置填写数字投稿分区。")
        if job.get("copyright") == 2 and not job.get("source", "").strip():
            raise ValueError("请在 B 站设置填写转载来源。")


async def bili_command(arguments, cwd, *, interactive=False):
    if not BILIUP.is_file():
        raise ValueError("安装包缺少 B 站投稿组件，请重新安装。")
    if interactive:
        # The child's console owns the QR and keyboard; neither is sent to Electron.
        args = [
            sys.executable,
            "-I",
            "-B",
            str(Path(__file__).resolve()),
            "--bili-login",
            str(cwd),
        ]
        process = await asyncio.create_subprocess_exec(
            *args, cwd=cwd, creationflags=subprocess.CREATE_NEW_CONSOLE
        )
        try:
            return await process.wait(), ""
        finally:
            if process.returncode is None:
                process.kill()
                await process.wait()
    process = await asyncio.create_subprocess_exec(
        str(BILIUP),
        "-u",
        str(cwd / "account.json"),
        *arguments,
        cwd=cwd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    # Only expose the published work ID. Limit retained diagnostic output even on multi-GB uploads.
    tail = b""
    try:
        while block := await process.stdout.read(8192):
            tail = (tail + block)[-32768:]
        return await process.wait(), tail.decode("utf-8", "replace")
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


def bili_terminal(directory):
    with (
        open("CONIN$", "rb", buffering=0) as inp,
        open("CONOUT$", "wb", buffering=0) as out,
    ):
        return subprocess.call(
            [str(BILIUP), "-u", str(directory / "account.json"), "login"],
            cwd=directory,
            stdin=inp,
            stdout=out,
            stderr=out,
        )


BVID = r"BV[0-9A-Za-z]{10}"


def bili_receipt(log):
    # biliup prints the structured response and then logs an explicit success.
    if not re.search(r"(?:APP|Web\s*|BCUT)接口投稿成功", log, re.I):
        return None
    for line in reversed(log.splitlines()):
        if not re.search(r"(?:\bcode\b[\"':=\s]+0\b)", line):
            continue
        match = re.search(
            r"\bbvid\b[\"':=\s]+(?:String\(\s*)?[\"']?(" + BVID + r")(?![0-9A-Za-z])",
            line,
        )
        if match:
            return match[1]
    return None


async def recent_titles(directory):
    code, log = await bili_command(["list", "--max-pages", "1"], directory)
    if code:
        return None
    # Upstream Archive::to_string_pretty prints BVID, title, status, separated by tabs.
    rows = (line.split("\t", 2) for line in log.splitlines())
    return {
        row[0]: row[1] for row in rows if len(row) == 3 and re.fullmatch(BVID, row[0])
    }


async def bili(request, data, directory, begin):
    op = request["operation"]
    if op == "login":
        progress("请在 B 站登录窗口选择二维码登录并用手机确认。")
        code, _ = await bili_command([], directory, interactive=True)
        if code or not (directory / "account.json").is_file():
            raise ValueError("B 站登录窗口已关闭或登录未完成。")
    if not (directory / "account.json").is_file():
        raise ValueError("请先登录 B 站。")
    code, _ = await bili_command(["renew"], directory)
    if code:
        raise ValueError("B 站未确认本机登录，请重新扫码。")
    if op != "publish":
        return {}
    job = request["job"]
    args = [
        "upload",
        job["video"],
        "--title",
        job["title"],
        "--desc",
        job["body"],
        "--tid",
        str(job["tid"]),
        "--copyright",
        str(job.get("copyright") or 1),
    ]
    if job.get("copyright") == 2:
        args += ["--source", job["source"]]
    tags = list(dict.fromkeys(re.findall(r"(?:^|\s)#([^\s#，,。！？]+)", job["body"])))[
        :12
    ]
    if tags:
        args += ["--tag", ",".join(tags)]
    if job.get("cover"):
        args += ["--cover", job["cover"]]
    before = await recent_titles(directory)
    progress("biliup 正在上传所选视频、封面和文案。")
    begin()
    code, log = await bili_command(args, directory)
    if code:
        raise ValueError("biliup 未取得确定回执，请先到 B 站创作中心核对。")
    work_id = bili_receipt(log)
    if not work_id and before is not None:
        after = await recent_titles(directory)
        if after is not None:
            matches = [
                item
                for item, title in after.items()
                if item not in before and title == job["title"]
            ]
            if len(matches) == 1:
                work_id = matches[0]
    if not work_id:
        raise ValueError(
            "biliup 已结束，尚未取得本次作品的 BV 号。请先核对 B 站稿件列表。"
        )
    return {
        "workId": work_id,
        "url": "https://www.bilibili.com/video/" + work_id,
        "message": "已核对 B 站返回的作品 BV 号。",
    }


async def browser_operation(request, data, directory, begin):
    platform, op = request["platform"], request["operation"]
    browser = request["browser"]
    if not browser or not Path(browser).is_file():
        raise ValueError("请安装 Google Chrome 或 Microsoft Edge 后再连接该平台。")
    async with async_playwright() as pw:
        context = await pw.chromium.launch_persistent_context(
            str(directory / "browser"),
            executable_path=browser,
            headless=False,
            chromium_sandbox=True,
            no_viewport=True,
            locale="zh-CN",
            args=["--start-minimized"] if op == "check" else [],
        )
        try:
            context.set_default_timeout(25000)
            page = context.pages[0] if context.pages else await context.new_page()
            if op == "review":
                closed = asyncio.Event()
                context.on("close", lambda *_: closed.set())
                page.on("close", lambda *_: closed.set())
                await page.goto(
                    MANAGE[platform], wait_until="domcontentloaded", timeout=90000
                )
                await asyncio.wait_for(closed.wait(), timeout=30 * 60)
                return {}
            await page.goto(
                ENTRY[platform], wait_until="domcontentloaded", timeout=90000
            )
            if op == "login":
                progress(
                    "请在打开的浏览器完成登录。工具箱会在看到投稿入口后保存这个会话。"
                )
            await wait_session(page, platform, 600 if op == "login" else 35)
            name = await nickname(page, platform)
            if op == "login":
                data["name"] = name
            elif data.get("name") and name and name != data["name"]:
                raise ValueError("当前窗口的账号与已绑定账号不同，请先重新登录并核对。")
            if op != "publish":
                return {}
            job = request["job"]
            scope, button = await prepare(page, platform, job, progress)
            message = await submit(page, scope, button, platform, job["title"], begin)
            return {"message": message}
        finally:
            try:
                await context.close()
            except Exception:
                pass


async def execute(request):
    op, platform = request["operation"], request["platform"]
    if (
        op not in {"login", "check", "publish", "review"}
        or platform not in EDITOR_NAMES
    ):
        raise ValueError("未知操作。")
    root = Path(request["profile"])
    current = binding(root)
    if op == "login":
        root.mkdir(parents=True, exist_ok=True)
        data = {"id": str(uuid.uuid4()), "name": ""}
        directory = root / data["id"]
        directory.mkdir()
    else:
        if not current:
            raise ValueError("尚未登录，请点该平台的「登录 / 换号」。")
        data = current
        directory = root / data["id"]
        if op == "publish":
            if request.get("expected") != data["id"]:
                raise ValueError("登录会话已更换，请重新核对本次投稿账号。")
            validate(request["job"], platform)
    started = False

    def begin():
        nonlocal started
        started = True
        emit(type="begin")

    try:
        result = await (
            bili(request, data, directory, begin)
            if platform == "bilibili"
            else browser_operation(request, data, directory, begin)
        )
        if op == "login":
            activate(root, data)
        if op == "publish":
            emit(type="result", state="submitted", **result)
        else:
            emit(
                type="result", state="ready", uid=data["id"], name=data.get("name", "")
            )
    except Exception as err:
        if isinstance(err, (ValueError, Rejected)):
            message = str(err)
        elif "closed" in str(err).lower():
            message = "创作窗口已关闭。"
        else:
            message = "创作台未在时限内完成此步骤，请检查登录、网络和当前页面提示。"
        emit(
            type="result",
            state="unknown" if started and not isinstance(err, Rejected) else "failed",
            message=message,
        )


async def main():
    first = sys.stdin.buffer.readline(250000)
    request = json.loads(first)
    task = asyncio.create_task(execute(request))
    loop = asyncio.get_running_loop()

    def monitor_parent():
        os.read(sys.stdin.fileno(), 1)
        if not loop.is_closed():
            try:
                loop.call_soon_threadsafe(task.cancel)
            except RuntimeError:
                pass

    threading.Thread(target=monitor_parent, daemon=True).start()
    try:
        await task
    except asyncio.CancelledError:
        pass


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--bili-login":
        sys.exit(bili_terminal(Path(sys.argv[2])))
    try:
        asyncio.run(main())
    except Exception as error:
        emit(
            type="result",
            state="failed",
            message=str(error)[:180]
            if isinstance(error, ValueError)
            else "投稿组件无法启动。",
        )
