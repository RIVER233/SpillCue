import {excerpt} from './bridge.mjs'
try {
  const input = []
  let total = 0
  for await (const chunk of process.stdin) {
    total += chunk.length
    if (total > 6*1024*1024) throw Error()
    input.push(chunk)
  }
  const e = JSON.parse(Buffer.concat(input).toString('utf8'))
  const r = e.tool_response
  if (e.hook_event_name === 'PostToolUse' && e.tool_name === 'Bash' &&
      !e.agent_id && !e.tool_input?.run_in_background && !e.tool_input?.dangerouslyDisableSandbox &&
      r && !r.stderr && !r.interrupted && !r.isImage && !r.truncated &&
      !r.persistedOutputPath && !r.backgroundTaskId && !r.exitCode && !r.isError &&
      !r.structuredContent && !r.fullOutputPath) {
    const value = excerpt('claude', e.session_id, e.cwd, e.tool_input?.command, r.stdout)
    if (value) process.stdout.write(JSON.stringify({hookSpecificOutput:{
      hookEventName:'PostToolUse', updatedToolOutput:{...r,stdout:value}
    }}))
  }
} catch { /* no hook response preserves the original tool result */ }
