# SpillCue preview adapters

For an isolated, single-user test with synthetic logs. Requires Node 24.9+ and the official CLI installed with `npm install --global spillcue@0.6.4`. The adapter is inert by default. No credential or external AI service is required to run the replay tests.

The npm package includes both adapters under `spillcue/plugins/spillcue-preview` inside the directory printed by `npm root -g`. Installing SpillCue does not register hooks. Set these variables in the test host environment before starting it.

- `SPILLCUE_NODE` must point to an absolute trusted Node executable, e.g. the result of `node -p "process.execPath"`.
- `SPILLCUE_CLI` must point to the trusted absolute path of `spillcue/cli.mjs` under the directory reported by `npm root -g`. The same version of spillcue must be on PATH for recalls.
- `SPILLCUE_HOME` may point to a private absolute archive directory (0700 on POSIX). Default is ~/.spillcue.
- Set `SPILLCUE_PREVIEW=on` only after checking permissions. Unset it to stop replacing output.

For Claude Code, use `claude --plugin-dir PATH_TO_EXTRACTED_FOLDER`. For OpenCode's @opencode-ai/plugin 1.19.6 hook API, copy index.mjs and bridge.mjs together outside auto-discovery folders, then register only the absolute file URL of index.mjs as a local plugin. Check installed host API compatibility before enabling.

Run `node replay.mjs` inside the extracted folder to check both adapters without a model or a live account. Generate the synthetic input with `spillcue qa fixture`. Only eligible complete Bash output larger than 4,000 bytes enters the preview flow. A preview contains a suggested recall command. Replace FIRST LAST with a 1-based inclusive range of at most 80 lines and run it in the original directory. A recall may itself send full lines to the model.

The CLI stores unencrypted originals locally for up to 24 hours subject to its cleanup policy. Session labels and the working directory separate normal usage. Anyone with local file access or the ability to run arbitrary CLI commands as the same account must be trusted. The labels are visible, not an access control boundary. Do not use in a shared service, untrusted repository or privileged shell. Hosts may retain the full output in their own logs. Disable the hook and remove its local configuration to uninstall.

This preview is for evaluation. No marketplace listing, model-token reduction or compatibility with every host release is claimed.
