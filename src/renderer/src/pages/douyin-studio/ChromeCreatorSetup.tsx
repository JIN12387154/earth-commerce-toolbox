import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import type { ChromeCreatorStatus } from '@shared/creator-accounts'
import { errorText } from './studio-state'

export default function ChromeCreatorSetup({
  brandId,
  brandName,
  disabled,
  onStatus
}: {
  brandId: string
  brandName: string
  disabled: boolean
  onStatus: (state: ChromeCreatorStatus) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<ChromeCreatorStatus>({ paired: false, connected: false })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const api = window.api.creatorAccounts
  useEffect(() => {
    let active = true
    const check = async (): Promise<void> => {
      try {
        const status = await api.chromeStatus(brandId)
        if (active) {
          setState(status)
          onStatus(status)
        }
      } catch (cause) {
        if (active) setError(errorText(cause))
      }
    }
    void check()
    const timer = open ? window.setInterval(check, 2000) : undefined
    window.addEventListener('focus', check)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [api, brandId, onStatus, open])
  const run = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }
  const label = state.connected ? 'Chrome 已连接' : state.paired ? 'Chrome 未连接' : '连接 Chrome'
  return (
    <>
      <div className="dys-between">
        <span className="dys-muted">抖音和视频号可使用 Chrome 中已登录的账号</span>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(true)}>
          {label}
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>连接已登录的 Chrome</DialogTitle>
            <DialogDescription>
              当前档案「{brandName}」。请在已登录抖音或视频号的 Chrome 配置文件中配对。
            </DialogDescription>
          </DialogHeader>
          {state.paired ? (
            <div className="dys-stack">
              <strong role="status">
                {state.connected
                  ? 'Chrome 已连接，可以检查平台登录。'
                  : '已配对，等待 Chrome 连接。'}
              </strong>
              <p>
                保持 Chrome 打开。扩展未连接时，点 Chrome 工具栏的拼图
                →「地球带货投稿助手」→「重新连接」。
              </p>
              <p>切换 Chrome 配置文件前，在这里解除配对，再到新配置文件配对。</p>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.chromeUnpair(brandId)
                    setState({ paired: false, connected: false })
                    onStatus({ paired: false, connected: false })
                    setMessage('已解除。旧扩展可点「清除本机配对」。')
                  })
                }
              >
                解除此档案的配对
              </Button>
            </div>
          ) : (
            <ol className="dys-stack list-decimal pl-5">
              <li>
                在 Chrome 地址栏输入 <code>chrome://extensions</code>
                。本地测试版请打开「开发者模式」，点「加载已解压的扩展程序」。
              </li>
              <li>
                选择下面按钮打开的 <code>chrome-creator</code> 文件夹。
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void run(async () => {
                        setMessage(await api.chromeFolder())
                      })
                    }
                  >
                    打开扩展文件夹
                  </Button>
                </div>
              </li>
              <li>
                点「复制配对码」，再点 Chrome 的拼图 →「地球带货投稿助手」。粘贴配对码，点「授权此
                Chrome 配置文件」。
                <div>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api.chromePair(brandId)
                        setMessage('配对码已复制，5 分钟内有效。')
                      })
                    }
                  >
                    复制配对码
                  </Button>
                </div>
              </li>
              <li>看到「Chrome 已连接」后回到投稿页，点「检查平台登录」。</li>
            </ol>
          )}
          {message && !state.connected && (
            <p className="dys-muted break-all" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="dys-error" role="alert">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
