# Hosted source scanning and PostgreSQL isolation

The pull request source scan uses the pinned Slopgate binary and repository rules to check the same changed TypeScript and Astro paths. Run this scan on Ubuntu 24.04, which provides the glibc 2.39 ABI required by the pinned Linux binary. OpenPrim Checks run `46891678976` failed before scanning any file because Ubuntu 22.04 lacked that ABI.

The measured workspace Gate stays on Ubuntu 22.04. It checks `unshare --map-current-user --ipc` before installing dependencies, as adopted in OpenPrim PR #16 after the Ubuntu 24.04 runner rejected the PostgreSQL user namespace mapping. Keep the tracked-secret scan, frozen install, browser prerequisites, resource controls, and complete measured `pnpm gate`.

The existing `gate` check must report failure for a pull request whose source scan fails or does not complete successfully. Main-branch pushes do not require a pull request source diff and still run the measured workspace Gate. A canceled workflow may be canceled without reporting success.
