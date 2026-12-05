"""Regression coverage for the local publisher. Browser fixtures never contact creator sites.

Run with resources/social-runtime/python/python.exe -I -B scripts/windows/test_social_publisher.py.
Set SAU_TEST_BROWSER to a Chromium executable to include the four local browser fixtures.
"""

import asyncio
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import urlsplit

sys.path.insert(
    0, str(Path(__file__).resolve().parents[2] / "resources/social-publisher")
)
import runner
import sites
from playwright.async_api import async_playwright

TITLE = "小小的测试视频"
BODY = "本机流程验收 #测试"
FILE_SIZE = 1_058_577_473
BV_OLD = "BV1AB411D7Qa"
BV_NEW = "BV1CD411D7Qb"


class BiliTests(unittest.IsolatedAsyncioTestCase):
    def test_structured_receipt_does_not_accept_a_link_in_copy(self):
        log = (
            'Response { code: 0, data: Some(Object {"bvid": String("'
            + BV_NEW
            + '")}) }\nAPP接口投稿成功'
        )
        self.assertEqual(runner.bili_receipt(log), BV_NEW)
        self.assertIsNone(
            runner.bili_receipt(
                "视频简介 https://www.bilibili.com/video/"
                + BV_OLD
                + "\nAPP接口投稿成功"
            )
        )

    async def test_new_id_in_list_and_exactly_one_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "account.json").write_text("{}")
            lines = BV_OLD + "\t" + TITLE + "\t已发布"
            calls = []

            async def command(args, _):
                calls.append(args)
                if args[0] != "list":
                    return 0, ""
                return 0, lines if len(
                    calls
                ) == 2 else lines + "\n" + BV_NEW + "\t" + TITLE + "\t审核中"

            begun = []
            job = dict(
                title=TITLE,
                body=BODY,
                tid="17",
                video="test.mp4",
                cover="selected.png",
                copyright=2,
                source="示例授权来源",
            )
            with (
                patch.object(runner, "bili_command", new=command),
                patch.object(runner, "progress"),
            ):
                result = await runner.bili(
                    dict(operation="publish", job=job),
                    {},
                    directory,
                    lambda: begun.append(True),
                )
            self.assertEqual([a[0] for a in calls], ["renew", "list", "upload", "list"])
            self.assertEqual(result["workId"], BV_NEW)
            self.assertEqual(begun, [True])
            for option, value in [
                ("--cover", "selected.png"),
                ("--source", "示例授权来源"),
                ("--tid", "17"),
                ("--tag", "测试"),
            ]:
                self.assertEqual(calls[2][calls[2].index(option) + 1], value)

    async def test_old_work_with_same_title_is_not_a_receipt(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "account.json").write_text("{}")

            async def command(args, _):
                return 0, BV_OLD + "\t" + TITLE + "\t已发布" if args[
                    0
                ] == "list" else ""

            job = dict(title=TITLE, body="", tid="17", video="test.mp4")
            with (
                patch.object(runner, "bili_command", new=command),
                patch.object(runner, "progress"),
                self.assertRaisesRegex(ValueError, "BV 号"),
            ):
                await runner.bili(
                    dict(operation="publish", job=job), {}, directory, lambda: None
                )

    async def test_platform_account_switch_stops_before_upload(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            runner.activate(
                directory, dict(id="c55d35f3-5ec6-4f44-afbe-f73bcdedea61", name="验收")
            )
            with patch.object(
                runner, "browser_operation", new_callable=AsyncMock
            ) as browser:
                with self.assertRaisesRegex(ValueError, "登录会话已更换"):
                    await runner.execute(
                        dict(
                            operation="publish",
                            platform="douyin",
                            profile=tmp,
                            expected="old",
                        )
                    )
                browser.assert_not_awaited()


VIDEO = '<input id="file" type="file" accept="video/*">'
TITLE_FIELD = '<input id="title" placeholder="填写作品标题">'
SEND = '<button id="send">发布</button>'
IMAGE = '<input id="cover" type="file" accept="image/*">'
COVER_DIALOG = "document.querySelector('#dialog').hidden=false"
CLOSE = "document.querySelector('#dialog').hidden=true"


def fixture(platform):
    if platform == "douyin":
        editor = (
            '<div class="container">'
            + VIDEO
            + "</div>"
            + TITLE_FIELD
            + '<div id="body" class="zone-container" contenteditable="true"></div>'
            + SEND
        )
        cover = (
            '<div class="cover-box"><img alt="封面"><button onclick="'
            + COVER_DIALOG
            + '">编辑封面</button></div><div hidden id="dialog" class="dy-creator-content-modal">'
            + IMAGE
            + '<button onclick="'
            + CLOSE
            + '">完成</button></div>'
        )
    elif platform == "kuaishou":
        editor = (
            VIDEO
            + TITLE_FIELD
            + '<span>作品描述</span><div id="body" contenteditable="true"></div>'
            + SEND
        )
        cover = (
            '<div><span>封面设置</span></div><div><div onclick="'
            + COVER_DIALOG
            + '">选择封面</div></div><div role="document" hidden class="ant-modal" id="dialog"><button>上传封面</button>'
            + IMAGE
            + '<button onclick="'
            + CLOSE
            + '">确认</button></div><div id="confirm" role="dialog" class="ant-modal-confirm-centered" hidden>确认发布？<button class="ant-btn-primary" id="accept">确定</button></div>'
        )
    elif platform == "xiaohongshu":
        editor = (
            '<div class="upload-content">'
            + VIDEO.replace('id="file"', 'id="file" class="upload-input"')
            + '</div><input id="title" placeholder="填写标题"><div contenteditable="true" id="body"><p data-placeholder="输入正文描述"><br></p></div>'
            + SEND
        )
        cover = (
            '<div class="upload-cover" onclick="'
            + COVER_DIALOG
            + '">选择封面</div><div class="d-modal" id="dialog" hidden><button>上传封面</button><div class="upload-wrapper">'
            + IMAGE
            + '</div><button onclick="'
            + CLOSE
            + '">确定</button></div>'
        )
    else:
        editor = (
            VIDEO.replace(' accept="video/*"', "")
            + '<input id="title" placeholder="填写短标题"><div id="body" class="input-editor" contenteditable="true"></div><div class="form-btns"><button id="send">发表</button></div>'
        )
        cover = (
            '<div class="vertical-cover-wrap" onclick="'
            + COVER_DIALOG
            + '">个人主页和分享卡片 (3:4) 编辑</div><div class="weui-desktop-dialog" id="dialog" hidden>编辑个人主页卡片<div class="single-cover-uploader-wrap">'
            + IMAGE
            + '</div><div class="weui-desktop-dialog__ft"><button class="weui-desktop-btn_primary" id="save">确认</button></div></div><div id="crop" hidden class="weui-desktop-dialog">裁剪封面图<div class="weui-desktop-dialog__ft"><button class="weui-desktop-btn_primary" id="crop-ok">确定</button></div></div>'
        )
    script = """
    const el = id => document.getElementById(id)
    const result = window.outcome = {sends:0, confirms:0, premature:false, cover:'', bytes:0, crop:false}
    el('file').onchange = e => {result.bytes=e.target.files[0].size;el('progress').hidden=false;
      setTimeout(()=>{el('progress').hidden=true},1500)}
    el('cover').onchange = e => {result.premature=!el('progress').hidden;result.cover=e.target.files[0].name
      if(el('crop')){el('crop').hidden=false;el('save').disabled=true}}
    if(el('save')) {el('crop-ok').onclick=()=>{result.crop=true;el('crop').hidden=true;el('save').disabled=false}
      el('save').onclick=()=>{el('dialog').hidden=true}}
    el('send').onclick=()=>{result.sends++; if(el('confirm'))el('confirm').hidden=false;else el('success').hidden=false}
    if(el('accept'))el('accept').onclick=()=>{result.confirms++;el('confirm').hidden=true;el('success').hidden=false}
    """
    return (
        "<!doctype html><meta charset=utf-8><style>[hidden]{display:none!important} #body{min-height:40px}p{min-height:1em}</style>"
        + editor
        + '<div hidden id="progress"><span>50%</span><button>取消上传</button></div>'
        + cover
        + '<div hidden id="success">发布成功</div><script>'
        + script
        + "</script>"
    )


@unittest.skipUnless(
    os.environ.get("SAU_TEST_BROWSER"),
    "Set SAU_TEST_BROWSER for loopback Chromium fixtures",
)
class CreatorFormTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.pw = await async_playwright().start()
        self.browser = await self.pw.chromium.launch(
            executable_path=os.environ["SAU_TEST_BROWSER"],
            headless=True,
            chromium_sandbox=True,
        )
        self.tmp = tempfile.TemporaryDirectory()
        self.video = Path(self.tmp.name) / "synthetic.mp4"
        with self.video.open("wb") as file:
            file.truncate(FILE_SIZE)
        self.cover = Path(self.tmp.name) / "selected.png"
        self.cover.write_bytes(b"fixture")

    async def asyncTearDown(self):
        await self.browser.close()
        await self.pw.stop()
        self.tmp.cleanup()

    async def test_list_receipt_requires_same_new_work_row(self):
        page = await self.browser.new_page()
        try:
            await page.set_content(
                "<ul><li><span>"
                + TITLE
                + "</span><time>昨天</time></li><li>另一个视频 刚刚发布</li></ul>"
            )
            self.assertFalse(await sites.fresh_listing(page.main_frame, TITLE))
            await page.locator("time").evaluate("t => t.innerText='刚刚发布'")
            self.assertTrue(await sites.fresh_listing(page.main_frame, TITLE))
        finally:
            await page.close()

    async def test_four_local_forms_preserve_material_and_confirm_once(self):
        for platform in ("douyin", "kuaishou", "xiaohongshu", "weixin"):
            with self.subTest(platform=platform):
                context = await self.browser.new_context(service_workers="block")
                requests = []

                async def router(route):
                    url = urlsplit(route.request.url)
                    if url.hostname != "127.0.0.1":
                        requests.append(url.hostname)
                        return await route.abort()
                    body = fixture(platform)
                    if url.path == "/platform":
                        body = '<meta charset=utf-8><button class="weui-desktop-btn" onclick="location.href=\'/platform/post/create\'">发表视频</button>'
                    if url.path == "/platform/post/create":
                        body = '<iframe width=900 height=600 src="/micro/post/create"></iframe>'
                    await route.fulfill(
                        content_type="text/html; charset=utf-8", body=body
                    )

                await context.route("**/*", router)
                page = await context.new_page()
                page.set_default_timeout(7000)
                try:
                    await page.goto(
                        "http://127.0.0.1"
                        + ("/platform" if platform == "weixin" else "/editor")
                    )
                    with patch.object(
                        sites,
                        "official",
                        side_effect=lambda _, url: (
                            urlsplit(url).hostname == "127.0.0.1"
                        ),
                    ):
                        await sites.wait_session(page, platform, 5)
                        job = dict(
                            title=TITLE,
                            body=BODY,
                            cover=str(self.cover),
                            video=str(self.video),
                        )
                        scope, button = await sites.prepare(
                            page, platform, job, lambda message: None
                        )
                        self.assertEqual(
                            (await scope.locator("#body").inner_text()).strip(), BODY
                        )
                        self.assertEqual(
                            await scope.locator("#title").input_value(), TITLE
                        )
                        observed = await scope.evaluate("window.outcome")
                        self.assertEqual(
                            (
                                observed["sends"],
                                observed["bytes"],
                                observed["cover"],
                                observed["premature"],
                            ),
                            (0, FILE_SIZE, self.cover.name, False),
                        )
                        if platform == "weixin":
                            self.assertTrue(observed["crop"])
                        begin = []
                        self.assertIn(
                            "成功",
                            await sites.submit(
                                page,
                                scope,
                                button,
                                platform,
                                TITLE,
                                lambda: begin.append(True),
                            ),
                        )
                        self.assertEqual(begin, [True])
                        observed = await scope.evaluate("window.outcome")
                        self.assertEqual(
                            (observed["sends"], observed["confirms"]),
                            (1, int(platform == "kuaishou")),
                        )
                        self.assertFalse(requests)
                finally:
                    await context.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
