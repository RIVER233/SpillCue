# Security model and independent review guide

This document describes what SpillCue tries to protect, whom it assumes is untrusted, and where the remaining risk lies. It is a review map, not a claim that the tool is suitable as a multi-user security boundary.

## Components and data flow

1. `core/index.ts` is a pure planner. It parses a caller-supplied text string and returns either the original text or a selected excerpt with line ranges. It never executes tool output and does not access files or the network.
2. `local/pipe.mjs` reads bounded standard input, decodes UTF-8 or BOM-marked UTF-16, invokes the planner, and stores verified originals through `storage/archive.ts`.
3. `local/host.mjs` starts Pi or DSH. Native Windows executables are spawned directly. npm `.cmd`/`.bat` shims require `cmd.exe`, so the module resolves the wrapper and constructs a quoted command line for it.
4. `pi/index.js`, `dsh/index.mjs`, and `dsh/cli.mjs` adapt the planner to host hooks. Each host supplies its own session, branch, workspace, tool, and permission facts. DSH's native spill remains the original source for DSH recall.
5. `cli.mjs` is the local entry point. It selects a host adapter or the standalone stdin/stdout preview commands.

Original logs and archives are sensitive. The model, the terminal, or another process may see excerpts or recovered lines, so the archive must be treated like the original transcript.

## Assets

- integrity of the local user's command execution and files;
- integrity, availability, and confidentiality of original tool output and archives;
- correctness of excerpts and the promise that uncertain cases retain the original;
- integrity of Pi/DSH session and spill data outside the archive;
- availability of the local CLI and host launches.

SpillCue does not hold model API credentials for Pi or DSH. It must not read or forward them.

## Trusted and untrusted inputs

Trusted for the local-tool model:

- the installed SpillCue code, Node.js runtime, operating system, and local user account;
- the user's environment, including `PATH`, `PATHEXT`, and `ComSpec`, and installed Pi/DSH binaries;
- the configured archive directory and its operating-system permissions;
- the caller that supplies scope and focus metadata to the Node.js API.

Potentially untrusted:

- shell/tool output, including test logs, Markdown, and web-fetched text;
- model-proposed focus targets and recall line ranges;
- command-line arguments derived by an upstream script from untrusted data;
- text rendered in a terminal, which may contain terminal control sequences;
- a stale, truncated, corrupted, or missing archive/host spill.

The planner is a heuristic evidence selector, not an authorization authority. Scope checks belong to the host adapters and storage layer.

## Security invariants

### Host launch and argument preservation

- Only Windows `.cmd`/`.bat` wrappers go through `cmd.exe`; native executables are spawned directly with an argument array and no shell.
- The wrapper is resolved from the effective environment's `PATH`/`PATHEXT` to a real file. A dot in a command name does not suppress PATHEXT lookup.
- Every batch argument is quoted for both the initial `cmd.exe` parse and the usual `%*` forward into the target process. Embedded quotes and backslashes are encoded, and percent signs are prevented from expanding environment variables.
- `cmd.exe` runs with AutoRun disabled (`/d`), extensions enabled (`/e:on`), delayed expansion disabled (`/v:off`), and the documented quoting rule (`/s`). Disabling delayed expansion matters because `!VAR!` must remain literal data.
- The wrapper path is passed as a full resolved path so npm's `%~dp0` still finds its package. Percent signs in the path receive the same protection.
- NUL, CR, LF, other C0 controls, DEL/C1 controls, and lone control characters are rejected instead of being allowed into the command grammar. Tab is the only permitted C0 whitespace inside an argument. Arguments that cannot be represented safely produce an error and no child process.
- A command line beyond the conservative `cmd.exe` length ceiling is rejected before spawning so truncation cannot remove a closing quote or change an argument.
- Error results keep the spawn-shaped contract expected by callers; callers set a nonzero exit status and do not silently continue as if the host started.

These properties prevent argument text from becoming syntax. They do not sandbox the launched host: once Pi or DSH starts, its intentional actions run with the current user's privileges.

### Parsing and reversible preview

- Untrusted tool text is parsed as data only. Nothing in `core/index.ts` evaluates JavaScript, PowerShell, shell syntax, or markup from the log.
- The planner selects complete lines with explicit ranges and never mutates the source string used for recovery.
- Budget, ambiguous focus, unsupported/mixed structure, truncation, incomplete output, malformed encoding, reference validation, and storage/write verification failures retain the original or reject the operation.
- ANSI CSI/OSC sequences (7-bit ESC or 8-bit C1), CRLF, and a leading BOM are ignored only for matching. Rendering preserves the original characters so line contents remain recoverable.
- Windows drive, UNC, and backslash paths compare slash directions equivalently without case sensitivity. POSIX paths remain case-sensitive.

Raw ANSI preservation is a deliberate diagnostic property, not permission to render untrusted text in a terminal. See residual risks below.

### Storage and references

- Archive files live under the configured local per-user directory. SQLite holds an index and either inline originals or verified external spill references.
- The CLI's session label plus working directory is a scoping mechanism for one local account, not authentication between users.
- References expire by index policy; logical revocation is not guaranteed secure erasure from every disk copy or host transcript.
- On POSIX systems the private-directory mode and ownership are checked. On Windows those POSIX mode bits are skipped; NTFS ACLs are the user's responsibility.

## Attacker capabilities considered

The main review attacker controls:

- arbitrary text inside a log, including ANSI/OSC/CSI sequences, CRLF, Unicode, misleading test-looking lines, or very long lines;
- untrusted strings that an application chooses to pass as arguments to the Windows host launcher, including quotes, backslashes, percent expressions, ampersands, pipes, redirections, carets, bangs, parentheses, and path separators;
- model output that proposes focus, line ranges, or tool calls, subject to host permissions.

The attacker does not already control the user's account, process environment, executable search path, installed host binaries, or OS command processor. A compromise of those is outside SpillCue's boundary and is generally equivalent to code execution already.

## Known residual risks and out-of-scope issues

- **Terminal escape injection through displayed text.** Matching strips control sequences, but previews and recall output preserve them for fidelity. Terminals may interpret cursor movement, hyperlinks, title changes, clipboard operations, or other sequences. Pipe to an agent or a sanitizing viewer when viewing untrusted logs. A future opt-in display sanitizer would be defense in depth, not a reason to weaken byte-preserving recall.
- **No OS sandbox.** Pi and DSH can intentionally run tools or model-proposed commands. Host permissions and approvals remain authoritative.
- **Environment hijacking.** `PATH`, `PATHEXT`, `ComSpec`, host shims, and the Node.js executable are trusted. SpillCue does not verify code signatures or attest installations.
- **Local archive confidentiality.** Same-account processes and administrators can read SQLite/spill data. Users need full-disk or account protection and explicit NTFS ACLs on Windows.
- **Heuristic classification.** Pester and other log formats can be imitated by crafted text. Misclassification only selects or retains text; it cannot execute it. When evidence is ambiguous, the tool should keep the original.
- **Non-CSI/OSC terminal escapes.** Matching only recognizes CSI/OSC forms; other escape families may remain in heuristics and render verbatim. This generally produces a conservative keep, not code execution, but remains terminal-display risk.
- **Local availability.** Inputs are capped for the CLI and budgets are validated. Embedders calling the Node.js API directly are responsible for bounding very large strings, batch sizes, concurrency, and storage latency.
- **Metadata and side channels.** File sizes, timings, counts, and host transcripts can leak usage patterns to parties who can already observe the account or host.

## Public versus private verification

Public, open-source verification:

- deterministic unit and portable tests under `test/`;
- Windows `.cmd` launch, argument-preservation, control-character, and length-limit regression tests;
- core parser tests for Pester, ANSI/C1, BOM/UTF-16, path focus, failure-open behavior, storage, pricing, and host adapters;
- offline score/stress evaluations and package-content checks in public CI.

Private CI verification:

- a broader non-destructive adversarial payload corpus and deterministic argument fuzzing against the public launcher;
- end-to-end launcher wiring checks with synthetic shims on private runners;
- integration checks against the maintainers' particular installed Pi/DSH hosts and their credentials-free loopback fixtures.

The private corpus contains no product behavior that the public implementation hides. It is kept separate to limit public distribution of a ready-made payload catalog and private host details, not as a security boundary. A reviewer does not need access to it to evaluate the design; findings in private tests that affect public guarantees are fixed in the open-source implementation and described in public regression tests without weaponized payloads.

No finite test suite, including the private corpus, proves that no bypass exists. Public statements should describe the tested properties and observed results, avoid saying "injection-proof" or "100% secure", and preserve the private reporting and coordinated disclosure path for new findings.

## Questions for independent reviewers

- Can any accepted argument terminate quoting, alter `%` expansion, activate delayed expansion, or inject a second command through a real npm-style `.cmd` wrapper?
- Can a crafted `PATH` entry, dotted command name, directory, or reparse point cause a different file to run than Windows lookup semantics imply?
- Can a rejected argument or oversized command line still start a child, leave a marker, or cause a partial launch?
- Can untrusted log or model content escape the reference's workspace/session/branch/tool/grant/expiry scope or cause wrong original lines to be returned as verified?
- Does every unusual parser or storage state fail toward keeping the original, without writing untrusted data outside the archive?
- Do public tests and documentation accurately state what is and is not protected?

Report suspected vulnerabilities through the private channels in [SECURITY.md](../SECURITY.md), not in a public issue.
