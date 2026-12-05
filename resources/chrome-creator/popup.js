const el = (id) => document.getElementById(id)
async function action(op, code) {
  try {
    el('detail').textContent = ''
    const state = await chrome.runtime.sendMessage({ op, code })
    if (state?.error) throw new Error(state.error)
    el('status').textContent = state.connected
      ? '已连接。现在可回到工具箱检查登录或投稿。'
      : state.paired
        ? '已配对，正在等待工具箱。'
        : '首次使用需要授权配对。'
    el('pair').hidden = state.paired
    el('paired').hidden = !state.paired
    if (state.paired) el('code').value = ''
  } catch (error) {
    el('detail').textContent = error.message
  }
}
el('pair').onsubmit = (event) => {
  event.preventDefault()
  void action('pair', el('code').value.trim())
}
el('reconnect').onclick = () => action('reconnect')
el('forget').onclick = () => action('forget')
void action('status')
