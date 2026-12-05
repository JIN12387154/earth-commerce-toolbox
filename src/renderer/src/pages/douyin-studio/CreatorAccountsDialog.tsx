import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  CREATOR_ACCOUNT_PLATFORMS,
  type CreatorBrand,
  type CreatorState
} from '@shared/creator-accounts'
import { platformGuides } from '@shared/platform-guides'
import { errorText } from './studio-state'

export function CreatorAccountsDialog({
  brand,
  open,
  onOpenChange,
  onUpdate
}: {
  brand: CreatorBrand
  open: boolean
  onOpenChange(open: boolean): void
  onUpdate(state: CreatorState): void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>行业账号档案</DialogTitle>
            <DialogDescription>
              当前档案为「{brand.name}」。各行业各自保存平台会话与投稿记录。
            </DialogDescription>
          </DialogHeader>
          <CreatorSettings brand={brand} onUpdate={onUpdate} />
        </DialogContent>
      )}
    </Dialog>
  )
}

function CreatorSettings({
  brand,
  onUpdate
}: {
  brand: CreatorBrand
  onUpdate(state: CreatorState): void
}): React.JSX.Element {
  const api = window.api.creatorAccounts
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState(brand.name)
  const [style, setStyle] = useState(brand.style)
  const [labels, setLabels] = useState(brand.labels)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)

  function edit(next: boolean): void {
    setAdding(next)
    setName(next ? '' : brand.name)
    setStyle(next ? '' : brand.style)
  }

  async function run(action: () => Promise<void>): Promise<void> {
    if (lock.current) return
    lock.current = true
    setError('')
    setBusy(true)
    try {
      await action()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  async function save(): Promise<void> {
    const fields = { name: name.trim(), style: style.trim() }
    const state = adding
      ? await api.create(fields)
      : await api.update({ ...fields, brandId: brand.id })
    onUpdate(state)
    const active = state.brands.find(({ id }) => id === brand.id) ?? brand
    setAdding(false)
    setName(active.name)
    setStyle(active.style)
    toast.success(adding ? '已新建档案，可从顶部切换' : '行业档案已保存')
  }

  return (
    <div className="dys-stack">
      <form
        className="dys-stack"
        onSubmit={(event) => {
          event.preventDefault()
          void run(save)
        }}
      >
        <div className="dys-between">
          <strong>{adding ? '新行业档案' : '档案信息'}</strong>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => edit(!adding)}
          >
            {adding ? '返回当前档案' : '新增行业档案'}
          </Button>
        </div>
        <label className="dys-form-field">
          <span>档案名称</span>
          <Input
            placeholder="例如家居、美妆"
            required
            maxLength={40}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="dys-form-field">
          <span>定位或内容风格（选填）</span>
          <Textarea
            rows={2}
            maxLength={2000}
            value={style}
            onChange={(event) => setStyle(event.target.value)}
          />
        </label>
        <Button className="self-end" size="sm" disabled={busy || !name.trim()}>
          {adding ? '创建档案' : '保存档案'}
        </Button>
      </form>
      {!adding && (
        <section className="dys-stack">
          <strong>平台账号备注与登录</strong>
          <p className="dys-muted">
            备注由你填写。实际账号与登录状态请在对应创作台内核对。抖音官方授权使用页面顶部的扫码入口。
          </p>
          {CREATOR_ACCOUNT_PLATFORMS.map((platform) => {
            const label = labels[platform] ?? ''
            const platformName = platformGuides[platform].name
            return (
              <div className="dys-creator-platform" key={platform}>
                <strong>{platformName}</strong>
                <Input
                  aria-label={`${platformName}账号备注`}
                  value={label}
                  placeholder="添加账号备注"
                  maxLength={120}
                  onChange={(event) => setLabels({ ...labels, [platform]: event.target.value })}
                />
                <div className="dys-inline">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || label.trim() === (brand.labels[platform] ?? '')}
                    onClick={() =>
                      void run(async () => {
                        const next = await api.setLabel({ brandId: brand.id, platform, label })
                        onUpdate(next)
                        toast.success('账号备注已保存')
                      })
                    }
                  >
                    保存备注
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(() => api.open({ brandId: brand.id, platform, mode: 'account' }))
                    }
                  >
                    打开登录页
                  </Button>
                </div>
              </div>
            )
          })}
        </section>
      )}
      {error && (
        <p className="dys-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
