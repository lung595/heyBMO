---
name: fedora-updates
description: Fedora updates - what is pending (dnf, flatpak, firmware), installing them, whether a reboot is needed. Fedora uses dnf5.
---

# Fedora updates

This PC runs Fedora with dnf5 (the `dnf` command), Flatpak apps and fwupd firmware.

## What is pending (read-only)

- First `system_info` part `updates`: counts and names for dnf and flatpak (kept 10 minutes).
- Details when asked: `dnf check-upgrade` (exit 100 means updates exist, not an error),
  `flatpak remote-ls --updates`, `fwupdmgr get-updates` (firmware).
- A kernel, mesa, systemd or glibc update usually needs a reboot: say so before.

## Install (always asks; admin for dnf)

- "Fais les mises à jour", "update everything": the `install_updates` tool, alone. One card, then dnf as admin and
  Flatpak apps, then the DMS plugins (through `dms plugins update`; a plugin with local changes is kept and listed),
  and it says whether a restart is needed. Do not chain run_shell commands for this.
- Only system packages, by hand: run_shell `dnf upgrade --refresh -y` with admin true. It can take minutes: the
  user sees the output live.
- Safer for a big batch: `dnf upgrade --offline -y` (admin), then the update happens at the next reboot; only
  `dnf offline reboot` (admin) if the user says reboot now.
- Flatpak apps: `flatpak update -y` (no admin for user installs; system installs may ask for the password in
  their own dialog).
- Firmware: `fwupdmgr update` only when the user asks for firmware by name.

## After

- Reboot needed? `install_updates` says it; else `dnf needs-restarting -r` (exit 1 means yes). Never reboot on your
  own: ask, then `pc_power` reboot.
- A failed transaction: read the last lines of the output, then `dnf history list | head`. Do not retry blindly.

## Never

- No Fedora release upgrade (`dnf system-upgrade`) unless the user asks for that version by name.
- No `dnf remove`, no repo or COPR change, no `--allowerasing` or `--skip-broken` without the user's yes on that
  exact line.
