// 打包上传商店用的 zip。用法：npm run pack
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(readFileSync(`${root}extension/manifest.json`, 'utf8'))
const zip = `${root}store/baizi-${version}.zip`
mkdirSync(`${root}store`, { recursive: true })
rmSync(zip, { force: true })
// manifest.json 要在 zip 的最外层
execFileSync('zip', ['-qrX', zip, '.', '-x', '.*', '*/.*'], { cwd: `${root}extension` })
console.log(zip)
