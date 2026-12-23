# Testing SpillCue in different hosts

[English](../README.md) · [简体中文](../README.zh-CN.md)

The core plans excerpts without a host. Every adapter owns its permissions and verifies that an original is available before it changes a tool result.

| Check | Environment | Observed result |
|---|---|---|
| Standalone CLI | Node.js on PATH, no Pi or DSH executable | A second process recovered the requested lines. A different session or working directory was rejected. |
| Windows standalone | Native Windows, Node 24.22.3, no agent install | Core and standalone tests passed, including Pester 3–6 parsing, ANSI/CRLF/BOM handling, UTF-16 input and a `.cmd` host shim. |
| Markdown | Plain UTF-8 text, two level-two headings | A multiword focus kept the requested section and original line numbers. The same input without a trust header was rejected when labeled as fetched web content. |
| Pi | 1.10.0, five CLI launches, local model stub | 6,670 bytes became 211 bytes. Observation and a disabled recall tool kept the complete result. The excerpt reached the next request without the omitted marker. A new process resumed the same session and recovered line 301. A separate session could not read it. |
| DeepSeek Harness | 0.3.0-rc.2, 32 headless launches, local model stub | Bash, web fetch, post-summary activation, optional adaptive mode, scoped recall, fallback, expiry and negative checks passed. |

## Reproduce

Use a clean checkout with Node 24.23.0. Core, standalone and mocked host tests require no agent install.

```bash
npm ci
npm run check
```

To run the real Pi suite, install the tested host separately in a scratch directory. PI_BIN is the **directory** containing the Pi executable. The script sets a private agent home, works in a temporary project and routes all scripted requests to 127.0.0.1.

```bash
pi_test=$(mktemp -d)
npm install --prefix "$pi_test" --ignore-scripts @earendil-works/pi-coding-agent@1.10.0
PI_BIN="$pi_test/node_modules/.bin" npm run test:pi
```

For the DSH suite, point DSH_DIR to the installation containing `node_modules/@deepseek-ai/dsh`.

```bash
DSH_DIR=/path/to/dsh-install npm run test:dsh
```

These tests check transport, preservation and recovery with a fixed script. A model may choose different tools or skip a needed read. Compare complete tasks with the same model and prompts. Check the answer and qualifying conditions before comparing the fees, including extra model turns for recovery. No savings or answer quality guarantee is implied by these byte counts.

## Windows

The core and standalone suite also runs on native Windows. Inputs with a UTF-16 LE/BE BOM are decoded, Pester results and ANSI CSI/OSC control sequences (7-bit ESC or 8-bit C1) are matched after removing control sequences, and Windows path focus accepts either slash direction without case sensitivity. `spillcue pi`, `spillcue run` and `spillcue recover` start npm `.cmd` shims through `cmd.exe`, including names containing dots. Arguments passed to a host cannot contain NUL, line breaks or other control characters except tabs; command lines beyond the `cmd.exe` limit are rejected. The launcher resolves the command, `PATH`, `PATHEXT` and `ComSpec` from the supplied environment when present.

The real Pi and DSH suites above create POSIX shell wrappers and set POSIX `PATH` and `HOME`; run them under Linux/WSL. On Windows the POSIX private-directory mode check is skipped, so restrict the archive directory with NTFS permissions.

## Boundaries

- Pi handles successful, direct, complete Bash results. It ignores nested calls and truncated results. It needs the original excerpt on the current session branch, the original session identity and the same working directory and active tool set. It cannot detect a change in an external sandbox policy that the host does not expose. Use a private archive per trust domain.
- Pi stores the original text in SQLite and supplies the excerpt through the native tool-result hook. DSH keeps its own native spill and session events. Each host has a separate reference namespace.
- Use the standalone pipeline within one local user account. The application controls the session label. Never expose this CLI as a multi-user retrieval service. For a service, use the [Node.js interface](core.md) with authenticated scope and a trusted storage boundary.
- The archived [DSH-specific evaluation notes](integration.md) describe the initial DSH workflow and storage benchmarks. Current results can be reproduced using the commands above.
- On Windows, host launch goes through `cmd.exe` only for `.cmd`/`.bat` shims; native executables are spawned directly. Arguments to host commands cannot contain NUL, CR, LF or other control characters except tab. This is an argument-preservation and command-injection boundary, not a general command sandbox: the launched host and anything it intentionally executes still run with the current user's privileges.
