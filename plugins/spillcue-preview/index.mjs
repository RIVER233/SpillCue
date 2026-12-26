import {excerpt} from './bridge.mjs'

// @opencode-ai/plugin 1.19.6 Plugin API.
export const SpillCue = async ({directory}) => ({
  'tool.execute.after': async (input, output) => {
    try {
      const m = output.metadata
      if (input.tool !== 'bash' || !m || m.exit !== 0 || m.truncated || m.outputPath ||
          m.error || m.interrupted || input.args?.workdir || input.args?.run_in_background) return
      if (m.output != null && m.output !== output.output) return
      const value = excerpt('opencode',input.sessionID,directory,input.args?.command,output.output)
      if (value) {
        if (m.output != null) m.output = value
        output.output = value
      }
    } catch { /* unsupported or failed requests keep the original text */ }
  }
})
