"""Desktop video workflows adapted from the four SAU browser uploaders (see sau_forms.py)."""

import asyncio
import re
from time import monotonic
from urllib.parse import parse_qs, urlsplit

from sau_forms import (
    ChannelsEditor,
    DouyinEditor,
    KuaishouEditor,
    XhsEditor,
    _click_visible_publish_confirm,
)

ENTRY = {
    "douyin": "https://creator.douyin.com/creator-micro/content/upload",
    "kuaishou": "https://cp.kuaishou.com/article/publish/video",
    "xiaohongshu": "https://creator.xiaohongshu.com/publish/publish?from=homepage&target=video",
    "weixin": "https://channels.weixin.qq.com/platform",
}
MANAGE = {
    "douyin": "https://creator.douyin.com/creator-micro/content/manage",
    "kuaishou": "https://cp.kuaishou.com/article/manage/video",
    "xiaohongshu": "https://creator.xiaohongshu.com/new/note-manager",
    "weixin": "https://channels.weixin.qq.com/platform/post/list",
}
VIDEO = {
    "douyin": "input.upload-btn-input, div[class^='container'] input[type=file][accept*='video']",
    "kuaishou": "input[type=file][accept*='video'], input[type=file][accept*='mp4']",
    "xiaohongshu": "div[class^='upload-content'] input.upload-input, input.upload-input[type=file]",
    "weixin": "input[type=file][accept*='video'], input[type=file][accept*='mp4']",
}
READY = {
    **VIDEO,
    "kuaishou": VIDEO["kuaishou"] + ",button[class^='_upload-btn']",
    "weixin": "button.weui-desktop-btn:has-text('发表视频'), " + VIDEO["weixin"],
}
PUBLIC_PATH = {
    "douyin": "/creator-micro/content/manage",
    "kuaishou": "/article/manage/video",
    "xiaohongshu": "/publish/success",
    "weixin": "/platform/post/list",
}
EDITOR_NAMES = {
    "douyin": "抖音",
    "kuaishou": "快手",
    "xiaohongshu": "小红书",
    "weixin": "视频号",
    "bilibili": "B站",
}
UPLOAD_SECONDS = 90 * 60


def official(platform, url):
    parts = urlsplit(url)
    hosts = {urlsplit(ENTRY[platform]).hostname}
    if platform == "xiaohongshu":
        hosts.add("creator.rednote.com")
    return (
        parts.scheme == "https"
        and parts.hostname in hosts
        and not parts.username
        and parts.port in (443, None)
    )


def frames(page, platform):
    return [frame for frame in page.frames if official(platform, frame.url)]


async def first_input(page, platform, selector, seconds=30, *, channels_video=False):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        for frame in frames(page, platform):
            element = frame.locator(selector).first
            if await element.count():
                return frame, element
        if channels_video:
            for frame in frames(page, platform):
                if not urlsplit(frame.url).path.rstrip("/").endswith("/post/create"):
                    continue
                untyped = frame.locator("input[type=file]:not([accept])")
                if (
                    await untyped.count() == 1
                    and not await untyped.locator(
                        'xpath=ancestor::*[contains(@class,"cover") or @role="dialog"]'
                    ).count()
                ):
                    return frame, untyped
        await asyncio.sleep(0.35)
    raise ValueError("创作台未显示所需的上传入口。请先完成登录或平台验证。")


async def session_ready(page, platform):
    if not official(platform, page.url):
        return False
    for frame in frames(page, platform):
        if await frame.locator(
            'input[placeholder*="验证码"]:visible, input[placeholder*="手机号"]:visible, [class*="login-modal"]:visible, [class*="captcha-dialog"]:visible'
        ).count():
            return False
        if await frame.get_by_text(
            re.compile(
                r"^(访问太频繁|操作过于频繁|请完成安全验证|扫码登录|扫码验证)(?:[，。！!].*)?$"
            )
        ).first.is_visible():
            return False
    for frame in frames(page, platform):
        if await frame.locator(READY[platform]).count():
            return True
    return False


async def wait_session(page, platform, seconds):
    deadline = monotonic() + seconds
    positive = 0
    while monotonic() < deadline and not page.is_closed():
        positive = positive + 1 if await session_ready(page, platform) else 0
        if positive >= 2:
            return
        await asyncio.sleep(0.75)
    raise ValueError(
        "尚未看到已登录的创作台入口。请在「登录 / 换号」内完成该平台登录或验证。"
    )


async def nickname(page, platform):
    for frame in frames(page, platform):
        fields = frame.locator(
            "[class*='user-name']:visible,[class*='nickname']:visible,[class*='account-name']:visible"
        )
        for field in (await fields.all())[:3]:
            name = (await field.inner_text()).strip()
            if name and len(name) <= 40 and "\n" not in name:
                return name
    return ""


async def ready_button(button, seconds=45):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        if await button.is_visible() and await button.is_enabled():
            css = (await button.get_attribute("class") or "").lower()
            if not re.search(r"(?:^|[-_ ])disabled(?:$|[-_ ])", css):
                return
        await asyncio.sleep(0.5)
    raise ValueError("平台投稿按钮仍不可用，请核对平台填写要求。")


async def wait_upload(scope, platform, marker, progress):
    deadline = monotonic() + UPLOAD_SECONDS
    last_message = ""
    while monotonic() < deadline:
        failure = scope.get_by_text(
            re.compile(
                r"^(上传失败|视频上传失败|文件上传失败|不支持的视频格式|文件大小超出限制)[！!。]?$"
            )
        ).first
        if await failure.is_visible():
            raise ValueError("平台报告视频上传失败，请在创作台核对文件与网络。")
        active = scope.get_by_text(
            re.compile(r"^(取消上传|正在上传(?:中)?[.…]*|上传中[.…]*)$")
        ).first
        pct = scope.get_by_text(re.compile(r"^\s*\d{1,3}(?:\.\d+)?%\s*$")).first
        percent = (await pct.inner_text()).strip() if await pct.is_visible() else ""
        incomplete = bool(percent and float(percent.rstrip("%")) < 100)
        if (
            not await active.is_visible()
            and not incomplete
            and await marker.is_visible()
            and await marker.is_enabled()
        ):
            css = await marker.get_attribute("class") or ""
            if "disabled" not in css.lower():
                return
        current = (
            "正在等待"
            + EDITOR_NAMES[platform]
            + "完成上传"
            + (" · " + percent if percent else "。")
        )
        if current != last_message:
            progress(current)
            last_message = current
        await asyncio.sleep(1)
    raise ValueError("平台在 90 分钟内未确认上传完成。")


async def douyin_cover(page, cover):
    area = page.locator('[class*="cover-"]').filter(has=page.locator("img")).first
    await area.hover()
    entry = page.get_by_text(re.compile(r"^(编辑封面|选择封面|设置封面)$")).first
    await (entry if await entry.is_visible() else area).click()
    dialog = page.locator("div.dy-creator-content-modal").first
    await dialog.wait_for(state="visible")
    portrait = dialog.get_by_text("设置竖封面", exact=True).first
    if await portrait.is_visible():
        await portrait.click()
    await dialog.locator(
        "input.semi-upload-hidden-input, input[type=file][accept*='image']"
    ).last.set_input_files(cover)
    done = dialog.get_by_role("button", name="完成", exact=True).first
    await ready_button(done)
    await done.click()
    confirm = (
        page.locator(".semi-modal-content:visible")
        .get_by_role("button", name=re.compile(r"^(确认|确定完成|仍然完成)$"))
        .first
    )
    if await confirm.is_visible():
        await confirm.click()
    await dialog.wait_for(state="hidden")


async def xhs_cover(page, cover):
    trigger = page.locator(
        "div.upload-cover,div.cover-plugin-preview div.default.pointer"
    ).first
    await trigger.click()
    await page.get_by_text("上传封面", exact=True).first.click()
    await page.locator(
        'div.upload-wrapper input[type="file"][accept*="image"]'
    ).first.set_input_files(cover)
    dialog = page.locator("div.d-modal:visible").first
    done = dialog.get_by_text("确定", exact=True).last
    await ready_button(done)
    await done.click()
    await dialog.wait_for(state="hidden")


async def channels_cover(scope, cover):
    editor = ChannelsEditor()
    selectors = [
        'div.vertical-cover-wrap:has-text("3:4")',
        "div.vertical-cover-wrap",
        '[class*="cover"]:has-text("分享卡片"):has-text("3:4") [class*="edit"]',
        '[class*="cover-preview"] :text-is("编辑")',
        '[class*="cover"] :text-is("编辑")',
    ]
    dialog = await editor.open_thumbnail_dialog(
        scope, selectors, ["编辑个人主页卡片", "编辑封面", "更换封面"]
    )
    if dialog is None:
        raise ValueError("视频已上传，但未找到所选封面的编辑窗口。")
    await editor.upload_thumbnail_in_dialog(scope, dialog, cover)
    await editor.confirm_thumbnail_crop(scope)
    await dialog.wait_for(state="hidden")


async def prepare(page, platform, job, progress):
    path, title, body, cover = job["video"], job["title"], job["body"], job.get("cover")
    if platform == "weixin" and urlsplit(page.url).path.rstrip("/") == "/platform":
        scope, entry = await first_input(
            page, platform, "button.weui-desktop-btn:has-text('发表视频')"
        )
        await entry.click()
    progress("正在向" + EDITOR_NAMES[platform] + "提交本机视频文件。")
    if platform == "kuaishou":
        scope, entry = await first_input(page, platform, READY[platform])
        if await entry.evaluate("e => e.tagName === 'BUTTON'"):
            async with page.expect_file_chooser() as chooser:
                await entry.click()
            await (await chooser.value).set_files(path)
        else:
            await entry.set_input_files(path)
    else:
        scope, field = await first_input(
            page, platform, VIDEO[platform], 90, channels_video=platform == "weixin"
        )
        await field.set_input_files(path)
    if platform == "douyin":
        # The editor can appear only after the entire video has finished transferring.
        await page.locator('input[placeholder*="填写作品标题"]').first.wait_for(
            state="visible", timeout=UPLOAD_SECONDS * 1000
        )
        await DouyinEditor().fill_title_and_description(page, title, body, [])
        button = page.get_by_role("button", name="发布", exact=True).first
        await wait_upload(page, platform, button, progress)
        if cover:
            await douyin_cover(page, cover)
    elif platform == "kuaishou":
        guide = scope.get_by_text("我知道了", exact=True).first
        if await guide.is_visible():
            await guide.click()
        label = scope.get_by_text(re.compile(r"^(作品描述|描述)$")).first
        field = label.locator("xpath=following::*[@contenteditable='true'][1]").first
        if not await field.count():
            field = scope.locator(
                "div[contenteditable=true],textarea[placeholder*='描述']"
            ).first
        title_field = scope.locator("input[placeholder*='标题']").first
        if await title_field.is_visible():
            await title_field.fill(title)
            await field.fill(body or title)
        else:
            await field.fill("\n\n".join(v for v in (title, body) if v))
        button = scope.get_by_text("发布", exact=True).last
        await wait_upload(scope, platform, button, progress)
        if cover:
            editor = KuaishouEditor()
            editor.thumbnail_path = cover
            await editor.set_thumbnail(scope)
    elif platform == "xiaohongshu":
        editor = XhsEditor()
        editor.title, editor.desc = title, body
        await page.locator('input[placeholder*="填写标题"]').first.wait_for(
            state="visible", timeout=UPLOAD_SECONDS * 1000
        )
        await editor.fill_title(page)
        await editor.fill_desc(page)
        button = page.get_by_role("button", name="发布", exact=True).first
        await wait_upload(page, platform, button, progress)
        if cover:
            await xhs_cover(page, cover)
    else:
        # The live Channels form can live inside its own same-origin micro-frontend.
        scope, description = await first_input(
            page,
            platform,
            "div.input-editor[contenteditable],div.input-editor [contenteditable]",
            90,
        )
        await description.fill(body or title)
        short = scope.locator(
            'input[placeholder*="短标题"],input[placeholder*="填写短标题"]'
        ).first
        if not await short.count():
            short = (
                scope.get_by_text("短标题", exact=True)
                .locator("..")
                .locator("xpath=following-sibling::div//input")
                .first
            )
        await short.fill(title)
        button = scope.locator('div.form-btns button:has-text("发表")').first
        if not await button.count():
            button = scope.get_by_role(
                "button", name=re.compile(r"^(发表|发布)$")
            ).first
        await wait_upload(scope, platform, button, progress)
        if cover:
            await channels_cover(scope, cover)
    await ready_button(button)
    return scope, button


async def fresh_listing(frame, title):
    # Old works can have the same title. Match the title and a new publication
    # time inside one visible work row before accepting a management-page redirect.
    rows = frame.locator(
        'tr:visible, [role=row]:visible, li:visible, article:visible, [class*="video-card"]:visible, [class*="work-card"]:visible, [class*="work-item"]:visible'
    )
    candidates = rows.filter(has=frame.get_by_text(title, exact=True)).filter(
        has_text=re.compile(
            r"刚刚(?:发布|发表)?|(?:发布|发表)于\s*\d{1,2}\s*秒前|\b\d{1,2}\s*秒前"
        )
    )
    return await candidates.count() == 1


async def submit(page, scope, button, platform, title, begin):
    success_text = re.compile(
        r"^(?:视频|作品|笔记)?(?:发布|发表|投稿|提交)成功(?:[！!。]|，.*)?$"
    )
    existing_success = {
        frame.url
        for frame in frames(page, platform)
        if await frame.get_by_text(success_text).first.is_visible()
    }
    previous_urls = {frame.url for frame in frames(page, platform)}
    await button.click(trial=True)
    begin()  # The next action may reach the platform even if the browser disconnects.
    await button.click()
    confirmed = False
    deadline = monotonic() + 120
    while monotonic() < deadline:
        for frame in frames(page, platform):
            path = urlsplit(frame.url).path.rstrip("/")
            in_result = path == PUBLIC_PATH[platform] or path.startswith(
                PUBLIC_PATH[platform] + "/"
            )
            success = frame.get_by_text(success_text).first
            visible = await success.is_visible()
            if not visible:
                existing_success.discard(frame.url)
            if visible and frame.url not in existing_success:
                return "平台返回投稿成功。"
            if frame.url not in previous_urls and in_result:
                query = parse_qs(urlsplit(frame.url).query)
                if platform == "xiaohongshu" or (
                    platform == "kuaishou"
                    and query.get("from") == ["publish"]
                    and query.get("status") == ["2"]
                ):
                    return "平台已跳转到本次投稿的完成页。"
                if await fresh_listing(frame, title):
                    return "已在平台作品列表中核对刚发表的同名作品。"
            rejected = frame.get_by_text(
                re.compile(r"^(?:投稿|发表|发布)失败(?:[：:].*)?$")
            ).first
            if await rejected.is_visible():
                raise Rejected("平台明确返回投稿失败。")
            if not confirmed:
                modal = (
                    frame.locator(
                        "[role=dialog]:visible,.ant-modal-confirm-centered:visible,.weui-desktop-dialog:visible"
                    )
                    .filter(
                        has_text=re.compile(
                            "确认(?:发布|发表)|确定(?:发布|发表)|是否(?:发布|发表)"
                        )
                    )
                    .first
                )
                if await modal.is_visible():
                    if platform == "kuaishou" and await _click_visible_publish_confirm(
                        frame
                    ):
                        confirmed = True
                    else:
                        accept = modal.get_by_role(
                            "button",
                            name=re.compile(
                                r"^(确认发布|确认发表|确定发布|确认|确定|发表)$"
                            ),
                        ).first
                        if await accept.is_visible():
                            await accept.click()
                            confirmed = True
        await asyncio.sleep(0.7)
    raise ValueError("平台尚未返回可核对的成功记录，请先查看作品列表。")


class Rejected(Exception):
    """The platform has explicitly rejected the confirmed request."""
