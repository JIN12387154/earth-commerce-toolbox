# 地球带货工具箱

本机创作者监测、作品下载、AI 内容分析与抖音运营。

## Windows 安装与更新

**[下载最新版 Windows x64 安装包与校验清单](https://github.com/JIN12387154/earth-commerce-toolbox/releases/latest)**

1. 在本仓库的 Releases 下载文件名以 `-x64.exe` 结尾的安装包，双击安装，打开桌面「地球带货日记·工作箱」。安装包包含浏览器内核、SQLite、FFmpeg 和 FFprobe，适用 Windows 10/11 x64。
2. 打开「抖音运营 → 投稿」，点各平台的「登录 / 换号」，连接自己的发布账号。
3. 查看抖音作品数据时，按提示点击「安装抖音官方 CLI」，并授权自己的账号。[抖音官方安装指南](https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md)
4. 点击左上角头像查看公告和「检查更新」。发现新版可打开下载页，退出旧版后运行新安装包。

## 通过 social-auto-upload 发布视频

1. 打开「抖音运营 → 投稿」，选择本机视频。抖音、快手、小红书、视频号在本机的 Chrome 或 Edge 登录，每个平台和行业各用自己的浏览器配置。B 站在 biliup 窗口选择二维码登录。安装包包含所需的 Python、Playwright 和 biliup。
2. 在对应平台点「登录 / 换号」，完成登录后点「检查平台登录」。B 站的「设置」里填写数字分区，并核对原创或转载。每个平台都可以单独改标题、文案和封面。
3. 勾选目标，点「一键发布」，核对账号和稿件，再点「确认发布」。任务列表按平台记录结果。提示「结果待核对」时打开创作台看作品列表，避免重复发布。
4. 视频发布采用 MIT 许可的上游稳定版 v1.0.0-skills.2 的表单逻辑，经桌面适配。素材直接提交给对应平台。原有图片稿仍可在创作台手动发布。[social-auto-upload 源码](https://github.com/dreammis/social-auto-upload/tree/7023053ec4c21bc85901cb5a66302f889ddc7fa9)

## 抖音运营

工作箱使用抖音官方 CLI。打开左侧「抖音运营」可查看当前账号和授权期限。

- 「选题推荐」展示近 7 天与关键词相关的作品、点赞数和来源。可切换到最新发布，保存可拍方向，并按账号找回本机选题草稿。
- 「作品复盘」读取本人作品的点赞、收藏、评论及分享，可对照已加载的作品规划下一条。
- 「评论」按作品浏览，可筛选提问并存入选题草稿。
- 「投稿」支持选择本机视频和制作封面。勾选平台，点「一键发布」，核对账号和平台当前的可见范围，再点「确认发布」。各平台的结果显示在「投稿任务与恢复」中。

抖音和模型服务使用本机配置。必要许可与版权说明见本地 LICENSE、NOTICE.txt。

开发者可在 Windows x64 使用 Node.js 24 和 Python 3.11 或更高版本构建。执行 `npm ci` 与 `npm run build:win` 生成安装包。Electron 与 SQLite 模块版本记录在锁文件中。

工作箱基于 dYm 3.4.0 修改。Windows 1.7.0 安装包所附 FFmpeg 和 FFprobe 的版本是 `N-127650-geceaa54a38`。[dYm 原项目](https://github.com/Everless321/dYm) · [FFmpeg 对应源码](https://github.com/FFmpeg/FFmpeg/tree/eceaa54a38) · [Windows 构建脚本](https://github.com/FFmpeg-Builds/FFmpeg-Builds)
