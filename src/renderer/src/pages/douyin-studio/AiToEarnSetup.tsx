import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { aiOrigin, type AiAccount, type AiSetup, type CloudPlatform } from '@shared/aitoearn'
import { errorText } from './studio-state'

export default function AiToEarnSetup({
  brandId,
  brandName,
  disabled,
  onChange
}: {
  brandId: string
  brandName: string
  disabled: boolean
  onChange: () => void
}): React.JSX.Element {
  const api = window.api.creatorAccounts
  const [open, setOpen] = useState(false)
  const [config, setConfig] = useState<AiSetup>()
  const [key, setKey] = useState('')
  const [options, setOptions] = useState<AiAccount[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const refresh = useCallback(async () => setConfig(await api.aiSetup(brandId)), [api, brandId])
  useEffect(() => {
    let current = true
    const check = async (): Promise<void> => {
      try {
        const data = await api.aiSetup(brandId)
        if (current) setConfig(data)
      } catch (e) {
        if (current) setError(errorText(e))
      }
    }
    void check()
    if (!open)
      return () => {
        current = false
      }
    const timer = window.setInterval(check, 2500)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [api, brandId, open])
  async function run(task: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await task()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const choose = (p: CloudPlatform, id: string) =>
    run(async () => {
      setConfig(await api.aiSelect({ brandId, platform: p, accountId: id }))
      onChange()
    })
  return (
    <div className="dys-chrome-row">
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(true)}>
        AiToEarn 发布设置
      </Button>
      <span className="dys-muted">
        {config?.connected ? 'Chrome 插件已连接' : '首次使用请连接 Chrome 插件或授权开放平台账号'}
      </span>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) {
            setKey('')
            setError('')
            setMessage('')
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>AiToEarn 发布设置</DialogTitle>
            <DialogDescription>为「{brandName}」选择实际发布账号。</DialogDescription>
          </DialogHeader>
          <section className="dys-stack">
            <strong>抖音、小红书、视频号 · Chrome</strong>
            <p>
              安装官方扩展后点「连接 Chrome」。在扩展里选「仅授权」，允许 <code>{aiOrigin}/</code>{' '}
              并刷新连接页。保持连接页打开。
            </p>
            <div className="dys-inline">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => api.aiOpen({ brandId, destination: 'extension' }))}
              >
                安装官方扩展
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.aiOpen({ brandId, destination: 'connect' })
                    onChange()
                    await refresh()
                  })
                }
              >
                连接 Chrome
              </Button>
            </div>
          </section>
          <section className="dys-stack">
            <strong>快手、B站 · AiToEarn 国内站</strong>
            <p>
              在本机保存你自己的 API Key。确认发布后，所选视频和封面会上传到 AiToEarn 素材空间。
            </p>
            <label className="dys-form-field">
              国内站 API Key
              <Input
                type="password"
                autoComplete="off"
                value={key}
                placeholder={config?.hasKey ? '已加密保存，可输入新密钥' : '输入国内站 API Key'}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <div className="dys-inline">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run(() => api.aiOpen({ brandId, destination: 'keys' }))}
              >
                获取 API Key
              </Button>
              <Button
                size="sm"
                disabled={busy || !key.trim()}
                onClick={() =>
                  void run(async () => {
                    setConfig(await api.aiKey({ brandId, key }))
                    setKey('')
                    setOptions([])
                    onChange()
                    setMessage('密钥已保存在本机。')
                  })
                }
              >
                保存密钥
              </Button>
              {config?.hasKey && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      setConfig(await api.aiKey({ brandId, key: '' }))
                      setKey('')
                      setOptions([])
                      onChange()
                      setMessage('密钥和账号选择已清除。')
                    })
                  }
                >
                  清除密钥
                </Button>
              )}
            </div>
            {config?.hasKey && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const accounts = await api.aiAccounts(brandId)
                      setOptions(accounts)
                      setMessage(
                        accounts.length
                          ? '请选择本行业使用的账号。'
                          : '还没有可用账号。请先授权，再刷新列表。'
                      )
                    })
                  }
                >
                  刷新已授权账号
                </Button>
                {(['kuaishou', 'bilibili'] as const).map((p) => {
                  const bound = config.accounts[p]
                  const list = options.filter((a) => a.platform === p)
                  return (
                    <div key={p} className="dys-inline">
                      <label className="dys-form-field grow">
                        {p === 'kuaishou' ? '快手账号' : 'B站账号'}
                        <select
                          className="dys-select"
                          value={bound?.id || ''}
                          disabled={busy}
                          onChange={(e) => void choose(p, e.target.value)}
                        >
                          <option value="">选择账号</option>
                          {bound && !list.some((a) => a.id === bound.id) && (
                            <option value={bound.id}>{bound.name}</option>
                          )}
                          {list.map((a) => (
                            <option value={a.id} key={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await api.aiLogin({ brandId, platform: p })
                            setMessage('请在浏览器完成授权，再点「刷新已授权账号」。')
                          })
                        }
                      >
                        授权账号
                      </Button>
                    </div>
                  )
                })}
              </>
            )}
          </section>
          {message && <p role="status">{message}</p>}
          {error && (
            <p role="alert" className="dys-error">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
