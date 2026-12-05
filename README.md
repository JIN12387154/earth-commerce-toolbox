# 地球带货工具箱

本机创作者监测、作品下载、AI 内容分析与抖音运营。

## Windows 安装与更新

**[下载最新版 Windows x64 安装包与校验清单](https://github.com/JIN12387154/earth-commerce-toolbox/releases/latest)**

1. 在本仓库的 Releases 下载 `EarthCommerceToolbox-Setup-1.7.0-x64.exe`，双击安装，打开桌面「地球带货日记·工作箱」。安装包包含 Electron、SQLite、FFmpeg 和 FFprobe。适用 Windows 10/11 x64。
2. 首次使用抖音运营时，如果页面提示缺少官方 CLI，点击「安装抖音官方 CLI」，完成后用自己的抖音 App 扫码。每个行业的投稿草稿和网页登录保存在当前电脑。安装包不含账号、浏览器会话或个人工程。[抖音官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)
3. 点击左上角头像查看公告和「检查更新」。工作箱也会在每次启动时检查 GitHub 的正式版。发现新版可以先看发布说明，再打开下载页，退出旧版后运行安装包。私有仓库可在「更新源」中为这台电脑保存仅有该仓库 Contents 读取权限的 fine-grained token。令牌由当前系统用户加密保存。[GitHub Releases 说明](https://docs.github.com/en/rest/releases/releases)

## 抖音运营

工作箱使用抖音官方 CLI。打开左侧「抖音运营」可查看当前账号和授权期限。

- 「选题推荐」展示近 7 天与关键词相关的作品、点赞数和来源。可切换到最新发布，保存可拍方向，并按账号找回本机选题草稿。
- 「作品复盘」读取本人作品的点赞、收藏、评论及分享，可对照已加载的作品规划下一条。
- 「评论」按作品浏览，可筛选提问并存入选题草稿。
- 「投稿」支持选择本机作品和从视频中选帧制作封面。核对账号、标题、话题和可见范围，生成预览后再次确认才会提交。初始可见范围为「仅自己」。

抖音和模型服务使用本机配置。必要许可与版权说明见本地 LICENSE、NOTICE.txt。

在 Windows x64 安装 Node.js 22 或 24 和 C++ 构建工具，执行 `npm ci` 与 `npm run build:win` 可生成 Windows 安装包。打包需要与 Electron 39.3.0 匹配的 better-sqlite3 原生模块。

工作箱基于 dYm 3.4.0 修改。Windows 1.7.0 安装包所附 FFmpeg 和 FFprobe 的版本是 `N-127650-geceaa54a38`。[dYm 原项目](https://github.com/Everless321/dYm) · [FFmpeg 对应源码](https://github.com/FFmpeg/FFmpeg/tree/eceaa54a38) · [Windows 构建脚本](https://github.com/FFmpeg-Builds/FFmpeg-Builds)
