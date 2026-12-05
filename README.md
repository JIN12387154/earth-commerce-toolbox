# 地球带货工具箱

本机创作者监测、作品下载、AI 内容分析与抖音运营。

## Windows 安装与更新

**[下载最新版 Windows x64 安装包与校验清单](https://github.com/JIN12387154/earth-commerce-toolbox/releases/latest)**

1. 在本仓库的 Releases 下载文件名以 `-x64.exe` 结尾的安装包，双击安装，打开桌面「地球带货日记·工作箱」。安装包包含浏览器内核、SQLite、FFmpeg 和 FFprobe，适用 Windows 10/11 x64。
2. 打开「抖音运营 → 投稿 → AiToEarn 发布设置」，连接自己的发布账号。
3. 查看抖音作品数据时，按提示点击「安装抖音官方 CLI」，并授权自己的账号。[抖音官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)
4. 点击左上角头像查看公告和「检查更新」。发现新版可打开下载页，退出旧版后运行新安装包。

## 连接 AiToEarn 并发布视频

1. 抖音、小红书和视频号使用已登录的 Chrome。在投稿页点「AiToEarn 发布设置 → 安装官方扩展」，再点「连接 Chrome」。在 AiToEarn 扩展中选择「仅授权」，允许 `http://127.0.0.1:43820/`，确认后刷新连接页并保持打开。[官方插件发布指南](https://docs.aitoearn.ai/zh/use/plugin-publish)
2. 快手和 B 站使用 AiToEarn 国内开放平台。点「获取 API Key」，将自己的密钥填入工具箱并保存，分别授权平台，点「刷新已授权账号」并选择本行业的账号。密钥由操作系统加密保存在本机。[国内站密钥](https://aitoearn.cn/zh-CN/developer/api-keys)
3. 在稿件中选择成片和封面，为 B 站选择投稿分区。点击「检查平台登录」，核对每个平台显示的账号名称。工具箱从开放平台读取快手、B 站当前的素材大小限制。
4. 勾选平台，点「一键发布」并核对确认单。快手和 B 站会把成片和封面上传至 AiToEarn 素材空间。平台作品号、作品链接和错误信息显示在「投稿任务与恢复」。如果开放平台已经创建任务，可用「查询 AiToEarn 回执」继续查询该次投稿。[开放平台发布流程](https://docs.aitoearn.ai/zh/use/publish-flow)

## 抖音运营

工作箱使用抖音官方 CLI。打开左侧「抖音运营」可查看当前账号和授权期限。

- 「选题推荐」展示近 7 天与关键词相关的作品、点赞数和来源。可切换到最新发布，保存可拍方向，并按账号找回本机选题草稿。
- 「作品复盘」读取本人作品的点赞、收藏、评论及分享，可对照已加载的作品规划下一条。
- 「评论」按作品浏览，可筛选提问并存入选题草稿。
- 「投稿」支持选择本机视频和制作封面。勾选平台，点「一键发布」，核对账号和平台当前的可见范围，再点「确认发布」。各平台的结果显示在「投稿任务与恢复」中。

抖音和模型服务使用本机配置。必要许可与版权说明见本地 LICENSE、NOTICE.txt。

开发者可在 Windows x64 使用 Node.js 24，执行 `npm ci` 与 `npm run build:win` 生成安装包。Electron 与 SQLite 模块版本记录在锁文件中。

工作箱基于 dYm 3.4.0 修改。Windows 1.7.0 安装包所附 FFmpeg 和 FFprobe 的版本是 `N-127650-geceaa54a38`。[dYm 原项目](https://github.com/Everless321/dYm) · [FFmpeg 对应源码](https://github.com/FFmpeg/FFmpeg/tree/eceaa54a38) · [Windows 构建脚本](https://github.com/FFmpeg-Builds/FFmpeg-Builds)
