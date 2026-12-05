"""Video editor helpers adapted from dreammis/social-auto-upload.
Upstream v1.0.0-skills.2, 7023053ec4c21bc85901cb5a66302f889ddc7fa9.
Copyright (c) 2023 dreammis. See SOCIAL-AUTO-UPLOAD-LICENSE.txt.
"""

from __future__ import annotations
import asyncio
import logging
import re
from playwright.async_api import Page

kuaishou_logger = logging.getLogger("social-auto-upload.kuaishou")
tencent_logger = logging.getLogger("social-auto-upload.tencent")


def _msg(icon, text):
    return text


class DouyinEditor:
    async def fill_title_and_description(
        self, page: Page, title: str, description: str, tags: list[str] | None = None
    ):
        # 2026-06 抖音发布页 DOM：标题=input[placeholder*=填写作品标题]，描述=div.zone-container[contenteditable]
        # version_2(post/video) 发布页要等视频上传完才渲染表单（实测约 40s），故等待超时给到 120s
        title_input = page.locator('input[placeholder*="填写作品标题"]').first
        await title_input.wait_for(state="visible", timeout=120000)
        await title_input.fill(title[:30])

        description_editor = page.locator(
            'div.zone-container[contenteditable="true"]'
        ).first
        await description_editor.wait_for(state="visible", timeout=120000)
        await description_editor.click()
        await page.keyboard.press("Control+KeyA")
        await page.keyboard.press("Delete")

        # 先填正文描述，再填 #话题（此前 description 参数未被写入，导致抖音只有标签没有正文）
        if description and description.strip():
            await page.keyboard.type(description.strip())

        for tag in tags or []:
            await page.keyboard.type(" #" + tag)
            await page.keyboard.press("Space")
        await page.keyboard.press("Escape")  # 收起话题下拉，避免浮层拦截后续点击


class KuaishouEditor:
    async def set_thumbnail(self, page: Page):
        if not self.thumbnail_path:
            return

        kuaishou_logger.info(_msg("🖼️", "小人准备设置封面"))

        cover_label = page.locator("span").filter(has_text="封面设置")
        await cover_label.wait_for(state="visible", timeout=30000)
        await (
            cover_label.locator("xpath=../following-sibling::div[1]")
            .locator("div")
            .nth(0)
            .click()
        )

        modal = page.locator('div[role="document"].ant-modal')
        await modal.wait_for(state="visible", timeout=30000)

        upload_cover_tab = modal.get_by_text("上传封面", exact=True)
        await upload_cover_tab.wait_for(state="visible", timeout=10000)
        await upload_cover_tab.click()

        file_input = modal.locator('input[type="file"]')
        await file_input.wait_for(state="attached", timeout=30000)
        await file_input.set_input_files(self.thumbnail_path)
        await asyncio.sleep(1)

        confirm_button = modal.get_by_role("button", name="确认", exact=True)
        await confirm_button.wait_for(state="visible", timeout=10000)
        await confirm_button.click()

        await modal.wait_for(state="hidden", timeout=30000)
        kuaishou_logger.info(_msg("🥳", "封面已经设置完成"))


async def _click_visible_publish_confirm(page: Page) -> bool:
    """Confirm an already-open Ant Design publish dialog before touching the page behind it."""
    modal = page.locator("div.ant-modal-confirm-centered:visible").first
    if not await modal.count():
        return False

    primary_button = modal.locator("button.ant-btn-primary:visible").first
    if not await primary_button.count():
        raise RuntimeError("快手发布确认弹窗已显示，但未找到可点击的主按钮")

    await primary_button.click(timeout=8000)
    return True


class XhsEditor:
    async def fill_title(self, page: Page) -> None:
        title_container = page.locator('input[placeholder*="填写标题"]')
        await title_container.fill(self.title[:20])

    async def fill_desc(self, page: Page) -> None:
        if not getattr(self, "desc", ""):
            return

        desc = page.locator('p[data-placeholder*="输入正文描述"]')
        await desc.click()
        await page.keyboard.press("Backspace")
        await page.keyboard.press("Control+KeyA")
        await page.keyboard.press("Delete")
        await page.keyboard.type(self.desc)
        await page.keyboard.press("Enter")


class ChannelsEditor:
    async def open_thumbnail_dialog(
        self, page: Page, selectors: list[str], dialog_titles: list[str]
    ):
        for selector in selectors:
            cover_entry = page.locator(selector).first
            try:
                if not await cover_entry.count():
                    continue
                await cover_entry.wait_for(state="visible", timeout=3000)
                await cover_entry.click()
                break
            except Exception:
                continue

        dialog = (
            page.locator("div.weui-desktop-dialog:visible")
            .filter(has_text=re.compile("|".join(map(re.escape, dialog_titles))))
            .first
        )
        await dialog.wait_for(state="visible", timeout=12000)
        return dialog

    async def confirm_thumbnail_crop(self, page: Page) -> None:
        crop_dialog = (
            page.locator("div.weui-desktop-dialog").filter(has_text="裁剪封面图").first
        )
        if not await crop_dialog.is_visible():
            return

        try:
            await crop_dialog.wait_for(state="visible", timeout=10000)
            crop_confirm_button = crop_dialog.locator(
                'div.weui-desktop-dialog__ft button.weui-desktop-btn_primary:has-text("确定")'
            ).first
            if await crop_confirm_button.count():
                await crop_confirm_button.wait_for(state="visible", timeout=5000)
                await crop_confirm_button.click()
                await page.wait_for_timeout(1000)
        except Exception as exc:
            raise ValueError("视频号未确认封面裁剪。") from exc

    async def upload_thumbnail_in_dialog(
        self, page: Page, cover_dialog, thumbnail_path: str
    ) -> None:
        await cover_dialog.wait_for(state="visible", timeout=5000)
        file_input = cover_dialog.locator(
            '.single-cover-uploader-wrap input[type="file"]'
        ).first
        await file_input.wait_for(state="attached", timeout=10000)
        await file_input.set_input_files(thumbnail_path)
        await page.wait_for_timeout(2000)
        await self.confirm_thumbnail_crop(page)

        confirm_button = cover_dialog.locator(
            'div.weui-desktop-dialog__ft button.weui-desktop-btn_primary:has-text("确认")'
        ).first
        await confirm_button.wait_for(state="visible", timeout=10000)
        await confirm_button.click()
