const { execFileSync } = require('node:child_process')
const { copyFileSync } = require('node:fs')
const { join } = require('node:path')

module.exports = function brandWindowsPackage(context) {
  if (context.electronPlatformName !== 'win32' || process.platform !== 'win32') return
  const version = context.packager.appInfo.version
  const name = '地球带货日记·工作箱'
  const executable = 'EarthCommerceToolbox.exe'
  const icon = 'desktop-icon.ico'
  copyFileSync(join(context.packager.projectDir, 'build', icon), join(context.appOutDir, icon))
  const editor = require.resolve('electron-winstaller/vendor/rcedit.exe')
  execFileSync(editor, [
    executable,
    '--set-file-version', version + '.0',
    '--set-product-version', version,
    '--set-version-string', 'ProductName', name,
    '--set-version-string', 'FileDescription', name,
    '--set-version-string', 'InternalName', 'EarthCommerceToolbox',
    '--set-version-string', 'OriginalFilename', 'EarthCommerceToolbox.exe',
    '--set-icon', icon
  ], { cwd: context.appOutDir, windowsHide: true })
}
