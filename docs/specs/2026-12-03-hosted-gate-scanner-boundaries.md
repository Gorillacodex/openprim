# Hosted source scanning and PostgreSQL isolation

The source checks run on both pull requests and main-branch pushes. After checkout, run the existing checksum-pinned Gitleaks command against the tracked source before any dependency setup, install, or project lifecycle code in either job. After Gitleaks passes, pull requests set up the pinned tools and scan the same changed TypeScript and Astro paths with the existing Slopgate rules. Run these checks on Ubuntu 24.04, which provides the glibc 2.39 ABI required by the pinned Linux binary. OpenPrim Checks run `46891678976` failed before scanning any changed file because Ubuntu 22.04 lacked that ABI.

The measured workspace Gate stays on Ubuntu 22.04. It checks `unshare --map-current-user --ipc` before installing dependencies, as adopted in OpenPrim PR #16 after the Ubuntu 24.04 runner rejected the PostgreSQL user namespace mapping. Preserve its frozen install, browser prerequisites, resource controls, and complete measured `pnpm gate`.

On either event, the existing `gate` check must report failure if the source-check job fails or otherwise finishes without success. Main-branch pushes satisfy the prerequisite through the tracked-secret scan alone. A canceled workflow may be canceled without reporting success.
