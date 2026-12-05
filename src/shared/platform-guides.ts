import type { DistributionPlatform } from './distribution'

export const rulesCheckedOn = '2026-12-05'

interface PlatformGuide {
  name: string
  video: string
  images: string
  cover: string
  sources: { label: string; url: string }[]
}

export const platformGuides: Record<DistributionPlatform, PlatformGuide> = {
  douyin: {
    name: '抖音',
    video: '抖音官方 CLI 的投稿命令以已安装版本为准。通过创作台发布时，请登录网页，上传视频并确认账号和可见范围。',
    images: '图集走创作者中心。抖音图文开放接口文档注明每组最多 30 张、每张最大 20 MB。网页实际可选数量以当前账号为准。',
    cover: '竖版视频可先做 9:16，图集首图可先做 3:4。在发布预览中检查文字裁切。',
    sources: [
      { label: '抖音开放 CLI 安装指南', url: 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/douyin-open-cli-installation-guide.md' },
      { label: '创建视频', url: 'https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/video-management/douyin/create-video/video-create' },
      { label: '图文发布', url: 'https://open.douyin.com/platform/resource/docs/openapi/video-management/douyin/publish-img/publish/' }
    ]
  },
  kuaishou: {
    name: '快手',
    video: '在快手创作者服务平台选视频、封面，确认作品说明再发布。开发者直投需要应用、用户授权和 user_video_publish 权限，发布后可按作品 ID 查结果。',
    images: '从创作者服务平台查看当前账号的图文入口。页面只提供视频时，可在快手 App 取用本次准备的图片。',
    cover: '竖屏内容可用 9:16。快手视频开放接口另要求单独提交小于 10 MB 的封面。',
    sources: [
      { label: '快手创建视频', url: 'https://open.kuaishou.com/platform/openApi?group=GROUP_OPEN_PLATFORM&menu=20' },
      { label: '快手创作者服务平台', url: 'https://cp.kuaishou.com/' }
    ]
  },
  xiaohongshu: {
    name: '小红书',
    video: '在小红书创作服务平台选「上传视频」，核对标题、正文和封面后发布。',
    images: '选「上传图文」，按阅读顺序上传。正文可以从工作箱复制，再在发布页核对。官方 JS 分享 SDK 对标题、正文、话题自动填充有限制。',
    cover: '图文可用 1080×1440 的 3:4 首图，同组图片可按同一画幅排版，把主要文字留在画面中央。',
    sources: [
      { label: '小红书创作服务平台', url: 'https://creator.xiaohongshu.com/' },
      { label: '小红书分享 SDK 说明', url: 'https://agora.xiaohongshu.com/doc/js' }
    ]
  },
  weixin: {
    name: '视频号',
    video: '微信扫码进入视频号助手，核对当前视频号，再选素材、填写描述并发表。',
    images: '先看当前视频号是否提供「发表图文」。网页缺少该入口时，可将准备好的图片用于微信手机端视频号。',
    cover: '竖屏视频可用 9:16。先看封面在作品列表与播放页的裁切，再调整标题位置。图片张数、时长和大小按该账号发表页显示。',
    sources: [
      { label: '微信视频号助手', url: 'https://channels.weixin.qq.com/' },
      { label: '腾讯视频号运营指引', url: 'https://training.tencentads.com/uploads/202108/0rhYyjKh_vk9HWG.pdf#page=15' }
    ]
  },
  bilibili: {
    name: 'B站',
    video: '在创作中心上传视频，核对分区、标签、版权与创作声明后投稿。开放平台另有经应用审核和用户授权的稿件能力。',
    images: '图文会打开创作中心。可在已开通的专栏入口排版，或在自己的动态中配图发文。发布前按实际内容填写创作声明。',
    cover: '视频可另备 1146×717 横封面，让主体和短标题居中，同时检查不同展示位置的裁切。',
    sources: [
      { label: '哔哩哔哩开放平台', url: 'https://open.bilibili.com/doc/4' },
      { label: '哔哩哔哩创作中心', url: 'https://member.bilibili.com/' }
    ]
  }
}
