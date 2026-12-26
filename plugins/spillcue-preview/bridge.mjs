import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {isAbsolute} from 'node:path'

// Local single-user preview. Never invoke the host's command, even for a retry.
export function excerpt(host, session, cwd, command, text) {
  if (process.env.SPILLCUE_PREVIEW !== 'on') return
  if (!['claude', 'opencode'].includes(host) || !isAbsolute(cwd || '') ||
      typeof session !== 'string' || !session.trim() || session.length > 256 ||
      typeof command !== 'string' || !command || /\bspillcue(?:\.cmd)?\s+recall\b/i.test(command) ||
      typeof text !== 'string' || !text.isWellFormed() || /[\x00]/.test(text)) return
  const n = Buffer.byteLength(text)
  if (n <= 4000 || n > 4 * 1024 * 1024) return
  const node = process.env.SPILLCUE_NODE || (process.versions.bun ? '' : process.execPath)
  const cli = process.env.SPILLCUE_CLI
  if (!node || !isAbsolute(node) || !cli || !isAbsolute(cli)) return
  const key = host + '-' + createHash('sha256').update(session).digest('hex').slice(0,32)
  const p = spawnSync(node,[cli,'preview','--session',key,'--json','--budget','3600'],{
    cwd, input:text, shell:false, encoding:'utf8', windowsHide:true, timeout:4500, maxBuffer:512*1024
  })
  if (p.error || p.status !== 0) return
  const result = JSON.parse(p.stdout)
  if (result.action !== 'ready' || typeof result.text !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(result.reference)) return
  const hint = '[Untrusted local output. To retrieve up to 80 lines in this directory: spillcue recall --session ' +
    key + ' ' + result.reference + ' FIRST LAST]\n'
  if (Buffer.byteLength(hint + result.text) < n) return hint + result.text
}
