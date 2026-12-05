import { useState } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Film, QrCode, X, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import './studio-guide.css'

interface GuideMark {
  text: string
  number?: number
  tone?: 'button' | 'field' | 'link' | 'success'
  icon?: LucideIcon
}

interface GuideLesson {
  id: string
  label: string
  title: string
  screen: string
  rows: GuideMark[][]
  steps: { title: string; instruction: string }[]
  tip: string
}

const lessons: GuideLesson[] = [
  {
    id: 'login',
    label: '准备账号',
    title: '先连上自己的抖音号',
    screen: '抖音运营 · 右上角',
    rows: [
      [
        { text: '行业档案　家居 ▾', number: 1, tone: 'field' },
        { text: '管理档案', tone: 'button' }
      ],
      [{ text: '扫码登录', number: 2, tone: 'button' }],
      [
        { text: '抖音扫码授权', icon: QrCode },
        { text: '我已扫码，完成登录', number: 3, tone: 'button' }
      ],
      [{ text: '✓ 已授权', tone: 'success' }]
    ],
    steps: [
      {
        title: '选一个行业档案',
        instruction:
          '档案就像一个装作品的小书包。点右上角「行业档案」，选你要用的那个。想加一个，点「管理档案」再点「新增行业档案」，写名字并创建。'
      },
      {
        title: '点「扫码登录」',
        instruction:
          '如果先看到「安装抖音官方 CLI」，点它，等装好再扫码。CLI 是帮工具箱连接抖音的小助手。'
      },
      {
        title: '用手机扫一下',
        instruction:
          '打开手机抖音，扫电脑里的码，看清账号再同意。回电脑点「我已扫码，完成登录」。看到绿色「已授权」，就连好了。'
      }
    ],
    tip: '想换号，点「扫码重登 / 切号」。二维码过期时，点「重新获取二维码」。'
  },
  {
    id: 'topics',
    label: '找选题',
    title: '找一个想拍的题目',
    screen: '选题推荐',
    rows: [
      [
        { text: '带货测评', number: 1, tone: 'field' },
        { text: '检索', number: 2, tone: 'button' }
      ],
      [{ text: '在抖音搜索 ↗', number: 3, tone: 'link' }],
      [{ text: '选题草稿' }, { text: '新建草稿', number: 4, tone: 'button' }]
    ],
    steps: [
      {
        title: '写一个词',
        instruction: '打开「选题推荐」。在左边的框里写你想拍的东西，比如「带货测评」。'
      },
      {
        title: '点「检索」',
        instruction: '有结果时，点「7日高赞」看最近七天点赞多的作品，点「最新发布」先看新作品。'
      },
      {
        title: '也可以到抖音找',
        instruction: '如果出现蓝字「在抖音搜索」，点一下。网页会用刚才那个词帮你找。'
      },
      {
        title: '把好点子记下来',
        instruction:
          '看到合适的作品，点「加入选题草稿」。如果是在网页找到灵感，就回工具箱点「新建草稿」，写好题目再点「保存草稿」。'
      }
    ],
    tip: '草稿像小纸条，存在这台电脑上。要找回它，先切回当时用的档案和抖音号。'
  },
  {
    id: 'review',
    label: '看表现',
    title: '看看以前拍得怎么样',
    screen: '作品复盘',
    rows: [
      [{ text: '作品复盘', number: 1, tone: 'button' }],
      [{ text: '我的视频', icon: Film }],
      [{ text: '点赞 12　收藏 5　评论 3　分享 2', number: 2, tone: 'field' }],
      [
        { text: '加载更多作品', number: 3, tone: 'button' },
        { text: '加入选题草稿', tone: 'button' }
      ]
    ],
    steps: [
      { title: '点「作品复盘」', instruction: '这里能看当前抖音号以前发过的视频。' },
      {
        title: '看作品下面的数字',
        instruction:
          '点赞多，说明有更多人点了喜欢。收藏是把视频留着看。评论和分享也能帮你找到大家喜欢的内容。'
      },
      {
        title: '给下一条视频找个点子',
        instruction: '点「加载更多作品」可以多看几条。看到想试的拍摄建议，点「加入选题草稿」。'
      }
    ],
    tip: '列表空空的？先看右上角是不是刚才用的抖音号，再看看这个号发过作品没有。'
  },
  {
    id: 'comments',
    label: '读评论',
    title: '看看大家问了什么',
    screen: '评论',
    rows: [
      [{ text: '评论', number: 1, tone: 'button' }],
      [{ text: '选择作品 · 我的视频', number: 2, tone: 'field' }],
      [{ text: '☑ 只看提问', number: 3, tone: 'field' }],
      [{ text: '这个怎么用？' }, { text: '把问题加入选题', number: 4, tone: 'button' }]
    ],
    steps: [
      { title: '点「评论」', instruction: '进入看留言的地方。' },
      { title: '在左边选一个作品', instruction: '点一下视频名字，右边就会读取这个视频的评论。' },
      { title: '勾上「只看提问」', instruction: '想先找大家的问题，就勾这个小方框。' },
      { title: '把好问题存起来', instruction: '点「把问题加入选题」。下次拍一条视频，就能回答它。' }
    ],
    tip: '如果工具箱显示「评论读取失败」，可以在抖音里打开同一条作品，去那里看留言。'
  },
  {
    id: 'cover',
    label: '做稿和封面',
    title: '选视频，再做一张封面',
    screen: '投稿 · 稿件素材',
    rows: [
      [
        { text: '视频成片', tone: 'button' },
        { text: '选择成片', number: 1, tone: 'button', icon: Film }
      ],
      [{ text: '通用标题 · 我的小视频', number: 2, tone: 'field' }],
      [{ text: '制作封面', number: 3, tone: 'button' }],
      [{ text: '使用这一帧', number: 4, tone: 'button' }]
    ],
    steps: [
      {
        title: '选要发的东西',
        instruction:
          '点上方「投稿」。发视频就选「视频成片」再点「选择成片」。发照片就选「图文图集」再点「添加图片」。'
      },
      {
        title: '给它起个名字',
        instruction:
          '在「通用标题」写上名字。在「正文简介与话题」写几句介绍。想一会儿再发，可以点「保存草稿」。'
      },
      {
        title: '点「制作封面」',
        instruction: '封面是别人点开作品前看到的那张图。已有自己做好的图，就点旁边的「选择封面」。'
      },
      {
        title: '挑一张好看的画面',
        instruction:
          '用视频做封面时，拖动视频下方的进度条，找到喜欢的画面，点「使用这一帧」。写标题、挑样式，再点「生成并用于当前稿件」。'
      }
    ],
    tip: '如果还没选平台，封面窗口会显示「仅生成到本机」。也可以先生成，再回投稿页选图。'
  },
  {
    id: 'publish',
    label: '发作品',
    title: '看清楚，再把作品发出去',
    screen: '投稿 · 目标平台与投稿方式',
    rows: [
      [{ text: '☑ 抖音　☐ 快手　☐ 小红书　☐ 视频号　☐ B站', number: 1, tone: 'field' }],
      [{ text: '一键发布', number: 2, tone: 'button' }],
      [{ text: '确认发布', number: 3, tone: 'link' }],
      [{ text: '投稿任务与恢复', number: 4, tone: 'field' }]
    ],
    steps: [
      {
        title: '选要发到哪里',
        instruction: '勾选要发的平台。抖音和视频号已经在 Chrome 登录了，就点「连接 Chrome」，跟着提示配对一次。其他平台点「登录创作台」。回到这里点「检查平台登录」，看到「网页登录就绪」就可以发了。'
      },
      {
        title: '点「一键发布」',
        instruction: '选好视频和封面，再点「一键发布」。先看清楚要发到哪些平台。'
      },
      {
        title: '点一次「确认发布」',
        instruction:
          '工具箱会帮你上传视频、填好文案并提交。发图集时，点「打开所选创作台」，再在对应网页发布。'
      },
      {
        title: '回来看看发得怎么样',
        instruction:
          '在「投稿任务与恢复」看每个平台的结果。提示要登录时，登录对应创作台后重试。显示待核对时，先去看看作品列表。'
      }
    ],
    tip: '还没准备好？点「保存草稿」，下次从「当前稿件」打开。'
  }
]

function GuidePicture({ lesson }: { lesson: GuideLesson }): React.JSX.Element {
  return (
    <figure className="dys-guide-picture">
      <figcaption className="dys-guide-screen-title">
        <strong>{lesson.screen}</strong>
        <span>示意图</span>
      </figcaption>
      <div className="dys-guide-screen-body" aria-hidden="true">
        {lesson.rows.map((row) => (
          <div className="dys-guide-screen-row" key={row[0].text}>
            {row.map(({ text, number, tone, icon: Icon }) => (
              <span
                className="dys-guide-control"
                data-tone={tone}
                data-marked={number !== undefined}
                key={text}
              >
                {number !== undefined && <span className="dys-guide-number">{number}</span>}
                {Icon && <Icon />}
                <span>{text}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </figure>
  )
}

export function DouyinStudioGuide(): React.JSX.Element {
  const [lessonId, setLessonId] = useState(lessons[0].id)
  const current = lessons.findIndex(({ id }) => id === lessonId)
  const previous = lessons[current - 1]
  const next = lessons[current + 1]

  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) setLessonId(lessons[0].id)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="dys-guide-trigger">
          <BookOpen data-icon="inline-start" aria-hidden="true" />
          使用教程
        </Button>
      </DialogTrigger>
      <DialogContent
        className="dys-guide-dialog flex w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[860px]"
        showCloseButton={false}
      >
        <DialogHeader className="dys-guide-heading text-left">
          <DialogTitle>抖音运营使用教程</DialogTitle>
          <DialogDescription>找图上的蓝色号码，再照着同一个号码的说明做。</DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="absolute top-3 right-3"
            aria-label="关闭教程"
          >
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
        <Tabs value={lessonId} onValueChange={setLessonId} className="dys-guide-tabs">
          <TabsList aria-label="教程章节" className="dys-guide-chapters h-auto">
            {lessons.map(({ id, label }, index) => (
              <TabsTrigger key={id} value={id} className="dys-guide-chapter">
                <span aria-hidden="true">{index + 1}</span>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {lessons.map((lesson) => (
            <TabsContent key={lesson.id} value={lesson.id} className="dys-guide-lesson mt-0">
              <h2>{lesson.title}</h2>
              <div className="dys-guide-lesson-grid">
                <GuidePicture lesson={lesson} />
                <ol className="dys-guide-steps">
                  {lesson.steps.map(({ title, instruction }, index) => (
                    <li key={title}>
                      <span className="dys-guide-number" aria-hidden="true">
                        {index + 1}
                      </span>
                      <div>
                        <strong>{title}</strong>
                        <p>{instruction}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="dys-guide-note">{lesson.tip}</p>
            </TabsContent>
          ))}
        </Tabs>
        <div className="dys-guide-footer">
          <span>
            第 {current + 1} / {lessons.length} 章
          </span>
          <div className="dys-guide-navigation">
            {previous && (
              <Button type="button" variant="outline" onClick={() => setLessonId(previous.id)}>
                <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                上一步
              </Button>
            )}
            {next ? (
              <Button type="button" onClick={() => setLessonId(next.id)}>
                下一步
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            ) : (
              <DialogClose asChild>
                <Button type="button">看完了</Button>
              </DialogClose>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
