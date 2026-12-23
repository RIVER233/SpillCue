# Security policy

SpillCue is a local, single-user tool that parses untrusted tool output into previews and can launch local Pi or DeepSeek Harness processes on Windows. We welcome independent security review of the open-source implementation and its public regression tests.

## Reporting a vulnerability

Please do not open a public issue containing exploit details, credentials, private logs, or archive contents.

1. Prefer GitHub's private vulnerability reporting: use **Report a vulnerability** on the repository's Security tab, or open <https://github.com/RIVER233/SpillCue/security/advisories/new>.
2. If private reporting is not enabled, contact the maintainer through <https://github.com/RIVER233> and ask for a private channel without disclosing technical details in public.

A useful report includes:

- the affected commit or release and the platform;
- the security property that is violated and why it matters;
- minimal steps or a proof of concept using synthetic data;
- the expected behavior and any suggested fix;
- whether the issue was found by independent review, fuzzing, or production use.

Use temporary directories and harmless markers or exit codes in demonstrations. Do not include real session identifiers, original tool output, API keys, or other private data. Redact screenshots and logs before sharing.

We aim to acknowledge reports on a best-effort basis, confirm the affected scope, and coordinate a fix and disclosure. This is a volunteer project without a bug bounty or a guaranteed response deadline.

## Disclosure and credit

Please give us a reasonable opportunity to fix and release a change before public disclosure. We will coordinate timing with the reporter and credit reporters who wish to be named. If a fix is available, publish defensive guidance and enough detail for users to assess risk without including secrets or private user data.

## Scope

In scope includes, for example:

- command injection or option/argument confusion in the Windows host launcher;
- a batch wrapper escaping the intended `cmd.exe` quoting or invoking a different executable than the resolved host;
- failures that expose data outside the documented session, workspace, branch, tool, grant, or expiry scope;
- corrupting or silently replacing original text instead of failing open;
- bypassing storage-integrity checks or writing attacker-controlled files outside the intended archive/patch locations.

The following are documented boundaries rather than vulnerabilities by themselves:

- Pi and DSH intentionally execute tools and model-directed actions with the current user's privileges; SpillCue is not a sandbox for those hosts;
- anyone who can modify the user's `PATH`, `PATHEXT`, `ComSpec`, installed host binaries, Node.js runtime, or environment already controls the process;
- the local archive is private data protected by the operating-system account and, on Windows, NTFS permissions chosen by the user;
- terminal control sequences are preserved in rendered original text for diagnostic fidelity; do not print untrusted logs directly to a terminal that acts on dangerous escape sequences;
- heuristic parsing may select the wrong excerpt from deliberately ambiguous text, but it must not execute tool output and must fall back to the original when uncertain.

See [docs/threat-model.md](docs/threat-model.md) for assets, trust boundaries, security invariants, and review questions.

## Independent review and safe harbor

Independent reviewers and researchers are invited to inspect the code, run the public tests, build their own harnesses, and report findings privately. We will not pursue legal action or ask a platform to penalize good-faith security research that:

- targets this repository's own code and test fixtures;
- uses only local, synthetic data and non-destructive proof-of-concept payloads;
- avoids accessing other people's accounts, systems, data, or third-party services;
- does not degrade availability or exfiltrate information; and
- reports findings privately and allows coordinated disclosure.

This invitation does not override the terms, policies, or laws applicable to the reviewer, and it does not authorize testing third-party hosts or services.

## Testing boundary

The public repository and its CI contain the protection implementation, offline evaluations, and basic regression tests, including tests for argument preservation and injection boundaries, control-character and length rejection, parser fail-open behavior, and storage/reference scoping. Passing them is evidence about those specific properties, not a proof of security or a warranty. More detailed adversarial payload corpora and tests against particular privately installed Pi/DSH hosts are maintained in a separate private CI repository. Those private tests are not required to understand or review the public security properties; the public tests and threat model are the supported review surface.

Please do not attach private CI logs, runner paths, host installation layouts, or credentials to public issues or pull requests.
