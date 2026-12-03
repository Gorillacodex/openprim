# Hosted gate verification

1. Run the checksum-pinned tracked-secret scan immediately after checkout on both events. On pull requests, run the existing changed-source command with its frozen toolchain only after the tracked-secret scan passes. Preserve the base SHA, tracked-file selection, and scanner rules.
2. Keep the workspace job on Ubuntu 22.04 with its isolation preflight and measured command. Check that `gate` requires a successful source-check job on both events. Check that a main push skips source tool setup and Slopgate after a successful tracked-secret scan.
3. Parse and review the workflow, exercise the event and prerequisite result matrix, and run the existing CI contract tests. The next hosted pull request and main push must execute their applicable source checks before the measured Gate.
