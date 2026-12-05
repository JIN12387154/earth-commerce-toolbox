# 地球带货工具箱

本机创作者监测、作品下载、AI 内容分析与抖音运营。

## Windows 安装与更新

**[下载最新版 Windows x64 安装包与校验清单](https://github.com/JIN12387154/earth-commerce-toolbox/releases/latest)**

1. 在本仓库的 Releases 下载文件名以 `-x64.exe` 结尾的安装包，双击安装，打开桌面「地球带货日记·工作箱」。安装包包含浏览器内核、SQLite、FFmpeg 和 FFprobe，适用 Windows 10/11 x64。
2. 打开「抖音运营 → 投稿」。抖音、视频号已在 Chrome 登录的用户，可点「连接 Chrome」配对。其他平台点「登录创作台」，完成登录后点「检查平台登录」。看到「网页登录就绪」即可投稿。
3. 查看抖音作品数据时，按提示点击「安装抖音官方 CLI」，并授权自己的账号。[抖音官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)
4. 点击左上角头像查看公告和「检查更新」。发现新版可打开下载页，退出旧版后运行新安装包。

## 使用 Chrome 中已登录的抖音和视频号

1. 安装工具箱，用平时的 Chrome 打开两个官方创作台，确认账号。每台电脑、每个行业档案首次使用时需要配对。
2. 本地开发验证使用随安装包附带的扩展。在「抖音运营 → 投稿 → 连接 Chrome」点「打开扩展文件夹」。在 Chrome 地址栏输入 `chrome://extensions`，打开「开发者模式」，点「加载已解压的扩展程序」，选择刚才的 `chrome-creator` 文件夹。面向普通用户的 Chrome 商店版本仍待发布者提交审核。[Chrome 分发说明](https://developer.chrome.com/docs/extensions/how-to/distribute)
3. 在工具箱点「复制配对码」，在 Chrome 拼图菜单打开「地球带货投稿助手」，粘贴并点「授权此 Chrome 配置文件」。回到投稿页后点「检查平台登录」。配对码 5 分钟有效，登录信息保留在 Chrome。可在工具箱解除此档案的配对。
4. 选择本机视频、封面和平台，核对 Chrome 当前账号及平台默认可见范围，点「一键发布」并确认。保持工具箱与 Chrome 打开。平台报告限频或要求验证时，该平台任务停止。提交后失去连接时先到作品列表核对，避免重复投稿。

## 抖音运营

工作箱使用抖音官方 CLI。打开左侧「抖音运营」可查看当前账号和授权期限。

- 「选题推荐」展示近 7 天与关键词相关的作品、点赞数和来源。可切换到最新发布，保存可拍方向，并按账号找回本机选题草稿。
- 「作品复盘」读取本人作品的点赞、收藏、评论及分享，可对照已加载的作品规划下一条。
- 「评论」按作品浏览，可筛选提问并存入选题草稿。
- 「投稿」支持选择本机视频和制作封面。勾选平台，点「一键发布」，核对账号和平台当前的可见范围，再点「确认发布」。各平台的结果显示在「投稿任务与恢复」中。

抖音和模型服务使用本机配置。必要许可与版权说明见本地 LICENSE、NOTICE.txt。

开发者可在 Windows x64 使用 Node.js 24，执行 `npm ci` 与 `npm run build:win` 生成安装包。Electron 与 SQLite 模块版本记录在锁文件中。

工作箱基于 dYm 3.4.0 修改。Windows 1.7.0 安装包所附 FFmpeg 和 FFprobe 的版本是 `N-127650-geceaa54a38`。[dYm 原项目](https://github.com/Everless321/dYm) · [FFmpeg 对应源码](https://github.com/FFmpeg/FFmpeg/tree/eceaa54a38) · [Windows 构建脚本](https://github.com/FFmpeg-Builds/FFmpeg-Builds)
