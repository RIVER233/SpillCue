# SpillCue

[简体中文](README.zh-CN.md) · [Releases](https://github.com/RIVER233/SpillCue/releases) · [npm](https://www.npmjs.com/package/spillcue) · [MIT](LICENSE)

**Why did the cart test fail?** SpillCue picks the assertion and its conditions out of 261 lines of output. If you later need line 156, you can retrieve it from that run, even after the log has been overwritten.

```text
[extract 261 lines | recall <ref>]
[omit 1-249]
FAILED tests/cart.py::test_total
 Expected: 120 CNY
 Received: 100 CNY
 Condition: coupon applied
[omit 254-261]
```

[Try this example offline](#try-it-offline) · [Pi extension](#pi-coding-agent) · [DeepSeek Harness plugin](#deepseek-harness) · [Feedback](https://github.com/RIVER233/SpillCue/issues)

In a separate [synthetic Pi test](docs/portable.md), 6,670 bytes of output became a 211-byte preview. The same session recovered line 301 after a restart. Actual costs depend on the model, caching and extra reads.

| Entry point | Inputs | Recovery |
|---|---|---|
| [CLI](#try-it-offline) | UTF-8 or BOM-marked UTF-16 shell logs and Markdown on stdin | `spillcue recall` from the same directory and session |
| [Node.js](#embed-in-another-agent) | Tool results supplied by your application | SQLite or your own spill store, scoped by the host |
| [Pi](#pi-coding-agent) | Successful, complete Bash text results | `spillcue_recall` on the current session branch |
| [DSH](#deepseek-harness) | Bash and `web_fetch` | `evidence_recall` backed by DSH spill and a SQLite index |
| [Claude Code / OpenCode](https://github.com/RIVER233/SpillCue/tree/v0.6.4/plugins/spillcue-preview) | Optional Bash preview adapters, disabled by default | Local CLI recall in a trusted single-user environment |

Start offline with a synthetic log. No model or API key is required. In Pi or DSH, start with `observe` to measure eligible output locally while keeping model input intact.

## Install

Use Node.js 24.9+ to install from [npm](https://www.npmjs.com/package/spillcue) and try the built-in log.

```bash
npm install --global spillcue@0.6.4
spillcue qa fixture | spillcue preview --session demo
```

For an offline install, download the [GitHub release archive](https://github.com/RIVER233/SpillCue/releases/download/v0.6.4/spillcue-0.6.4.tgz) and run `npm install --global ./spillcue-0.6.4.tgz`.

Or try the source checkout for the current Bash session.

```bash
npm ci
npm run build
SPILLCUE_DIR="$PWD"
spillcue() { node "$SPILLCUE_DIR/cli.mjs" "$@"; }
```

## Try it offline

This example generates a synthetic test log. Capture the preview once and use its reference from another process.

```bash
excerpt=$(spillcue qa fixture | spillcue preview --session demo)
printf '%s\n' "$excerpt"
ref=$(printf '%s\n' "$excerpt" | sed -n '1s/.*recall \([0-9a-f-]*\)\].*/\1/p')
spillcue recall --session demo "$ref" 156 156
```

The recovered line is `OMITTED_EVIDENCE_7294`. You can also copy the reference from the header directly. Line numbers are 1-based and inclusive.

```bash
spillcue preview --session build --focus tests/cart.py::test_total --budget 1200 < test.log
spillcue preview --session docs --kind markdown --focus "Rate limits" < guide.md
```

- Use `--json` for a machine-readable result. A `ready` result includes `reference`, `ranges`, and `text`. A `keep` result returns the original text and a reason.
- Shell mode recognizes test assertions (including Pester results), Python tracebacks, and VALUE, LIMIT, and NOTE records. ANSI CSI/OSC control sequences (7-bit ESC or 8-bit C1), CRLF and a leading BOM are ignored when matching. Supply the complete command output. The filter never executes it.
- Markdown mode keeps the introduction and complete level-two sections. Supply at least two `##` headings. An explicit focus must match one heading exactly. Unsupported structures, fenced code and failed storage checks keep the full input.
- Each input may be up to 4 MiB. Supply valid UTF-8; UTF-16 LE/BE with a BOM (for example Windows PowerShell redirects) is decoded first. Preview budgets range from 512 to 8,000 bytes, default 4,000. Oversized or invalid input fails with a nonzero exit status. Each read returns at most 80 lines.

## Windows

Pester 3 through 6 result lines are recognized, including start markers, colour codes and collected `[0]` failure details. Matching ignores CRLF and a leading BOM. Focus matching accepts either slash direction and ignores case for Windows paths. Inputs with a UTF-16 LE/BE BOM, such as a Windows PowerShell redirect, are decoded first.

PowerShell does not implement `<` redirection. Use `cmd.exe` for that form, or in PowerShell 7 pipe a UTF-8 file with `Get-Content -Raw`. `spillcue pi` and `spillcue run` start npm's `.cmd` shims through `cmd.exe`; arguments keep their spaces, quotes and literal percent signs. NUL, line breaks and other control characters except tabs are rejected because `cmd.exe` treats some as syntax, and oversized command lines are rejected before `cmd.exe` can truncate them.

Recommended scope on Windows: use native Windows for the core library and standalone CLI, and use Linux/WSL2 for Pi and DSH host integration and evaluation scripts. The POSIX private-directory check is skipped on Windows; restrict the archive directory to your account with NTFS permissions:

```powershell
$dir = if ($env:SPILLCUE_HOME) { $env:SPILLCUE_HOME } else { Join-Path $HOME '.spillcue' }
New-Item -ItemType Directory -Force -Path $dir | Out-Null
icacls $dir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F"
```

## Embed in another agent

Install the same tarball in your project without `--global`. The core and archive have no dependency on Pi or DSH. This example uses an in-memory store for one process.

```js
import { Archive, preview } from 'spillcue/archive'

const db = new Archive(':memory:')
const scope = { workspace: 'project', session: 'run-1', branch: 'main', grant: 'local' }
try {
  const result = await preview(db, scope, {
    id: 'call-1', kind: 'shell', status: 'ok', complete: true, budget: 800,
    text: 'progress\n'.repeat(500) + 'FAILED cart\n Expected: 2\n Received: 1',
    focus: { intent: 'preview', epoch: '1', revision: '1' }
  }, { live: true, canRecall: () => true })
  if (result.action === 'ready') {
    console.log(result.text)
    console.log(await db.read(scope, result.reference, { first: 501, last: 503 }))
  }
} finally {
  db.close()
}
```

For production, derive the scope from trusted host state, check permissions again on every read, and replace the demo callback with a real check that recovery is available. Treat recovered content as untrusted. See [core and storage interfaces](docs/core.md).

## Pi coding agent

Install the extension in observation mode. Use `/spillcue` in Pi to see session counts.

```bash
pi install npm:spillcue@0.6.4
```

To switch to the one-off launcher below, run `pi remove npm:spillcue@0.6.4` first to avoid loading the extension twice.

With `pi` on PATH, start a session using one of these commands. Host commands use your configured model and permissions and may incur charges.

```bash
spillcue pi --observe
spillcue pi --on
spillcue pi --recover --session SESSION_ID
```

The wrapper loads a [Pi extension](https://docs.pi.dev/latest/extensions) for this invocation. Observation is the default. Use `/spillcue` inside Pi for session counts. In print mode observation writes a summary to stderr. To focus on a particular test, start your prompt with `[focus tests/cart.py::test_total]`.

With `--on`, successful top-level Bash results over 4,000 bytes are eligible. The extension keeps errors, truncated results, nested tool calls, and mixed content intact. If you specify `--tools`, include both `bash` and `spillcue_recall`. Recovery requires the same working directory, session, active tool names and an excerpt on the current branch. Use `--recover` to read existing references without creating new ones.

## DeepSeek Harness

**Install in the headless profile.** With DSH and pnpm on your PATH, run the following commands.

```bash
dsh plugin --profile headless add spillcue@0.6.4
dsh --profile headless --dump-config | grep spillcue
```

The bundle observes Bash by default, preserves complete results and writes numeric counts to `spillcue/counts.jsonl` under your DSH home. Run `dsh plugin --profile headless remove spillcue` before using the per-run preview and recall workflow below to avoid loading the plugin twice.

Use a trusted project with `dsh` on PATH. Only these DSH settings persist across invocations.

```bash
spillcue use observe
spillcue run --json "Run the tests and explain the failure"
spillcue status
spillcue set bash on
spillcue set webfetch observe
spillcue run --session-id "$SESSION_ID" "Check the condition that led to the failure"
```

Set `SESSION_ID` from the first run's JSON output. Changes apply to the next `spillcue run` sharing the same DSH home. Plain `dsh` invocations keep their own settings. Use `spillcue recover --session-id "$SESSION_ID" "Check line 156"` for read-only recovery.

| Mode | Behavior |
|---|---|
| `observe` | Keep full results and count potential byte savings |
| `on` | Preview eligible results after verifying storage |
| `auto` | Start after a successful automatic DSH summary, including on resume |
| `adaptive` | Experimental opt-in based on token usage and a chosen tariff |
| `off` | Skip this tool |

```bash
spillcue preset
spillcue use debug
spillcue set bash auto 2400
spillcue set webfetch on 6000
spillcue save my-work
spillcue use my-work
```

The debug preset enables Bash and observes web fetches. Research does the reverse. The other presets apply observe, auto or off to both tools. Budgets include the recovery hint. Web previews preserve the URL, HTTP status, trust notice and Markdown sections. Use a single-word focus such as `[focus Limits]` at the start of the prompt. DSH recovery checks the original workspace, session, permission preset and sandbox.

### Costs and quality

```bash
spillcue cost --list
spillcue cost deepseek-flash:peak before.jsonl after.jsonl
spillcue cost deepseek-flash:peak session:BEFORE_ID session:AFTER_ID
spillcue set bash adaptive deepseek-flash:peak
```

Use your actual tariff. JSONL accepts one usage object per call. Session IDs refer to DSH. Positive `saved` means the second run cost less at the chosen rates. Totals include reported cache reads and writes. Byte savings alone cannot establish billing savings.

Adaptive mode compares the estimated value of the new input removed with the price of one more call at the current step's usage mix. It keeps the original if cache usage is unknown or the margin is too small. No built-in preset enables this experiment. Use `spillcue set bash on` to return to fixed rules.

## Storage and limits

Standalone and Pi use separate SQLite files under `~/.spillcue`. To override this, set `SPILLCUE_HOME` to an absolute private directory. The CLI session label scopes lookups within a trusted local account. Anyone with access to the database can read its contents. DSH uses its own spill service and `$DSH_HOME/spillcue` (default `~/.dsh/spillcue`).

References expire after 24 hours. Expiration does not erase every copy from disk or from host transcripts. Keep these files private. Avoid running multiple filters on the same tool. When every detail matters, use the original output.

## Verification and maintenance

Tested on Linux / WSL with Node 24.23.0, Pi 1.10.0 and DSH 0.3.0-rc.2. Core and standalone tests also pass on native Windows with Node 24.22.3. The [integration tests](docs/portable.md) use real host processes with a loopback model stub. They verify what the model receives and what can be recovered. Evaluate answer quality and API costs on representative tasks before enabling previews.

Security is reviewed as a local single-user boundary, not as a sandbox for Pi or DSH. Read the [security model and independent review guide](docs/threat-model.md); report suspected vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Public CI runs the open-source tests on Linux/WSL and native Windows, including regression checks for Windows batch argument preservation and injection boundaries, control-character and command-length rejection, ANSI/path parsing, and failure-open behavior. These tests are evidence for specific properties, not a guarantee that no bypass exists. A broader non-destructive adversarial corpus and checks against maintainers' privately installed hosts run in separate private CI; they do not hide any public product behavior.

Provided as-is. Pin a verified version. There is no ongoing host compatibility or support commitment.

For longer-term tracking of document revisions and stale citations, see our companion project [WarpBeam](https://github.com/RIVER233/WarpBeam).

[MIT](LICENSE) © 2026 SpillCue contributors.
