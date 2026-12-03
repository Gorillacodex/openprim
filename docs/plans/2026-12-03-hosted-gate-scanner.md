# Hosted gate verification

1. Run the existing changed-source command with its frozen toolchain on Ubuntu 24.04. Preserve the pull request event guard, base SHA, tracked-file selection, and scanner rules.
2. Keep the workspace job on Ubuntu 22.04 with its isolation preflight and measured command. Check that `gate` runs after a successful pull request scan and fails after any other completed pull request scan result. Check that a main push can run `gate` when the scan is skipped.
3. Parse and review the workflow and run the existing CI contract tests. The next hosted pull request must execute both jobs before it can demonstrate end-to-end gate success.
