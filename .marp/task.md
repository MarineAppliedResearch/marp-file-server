---
task: MarineAppliedResearch/marp-file-server#8
repos: [marp-file-server, marp-api]
status: implementing
needs: []
---

## Goal

An administrator chooses where a file server's backups go, and which files go there, on MARP's
admin page.

## Requirements

- **R1** — A location is picked by looking through the drives and folders of the file server's
  computer, and a folder can be made there. Files are never shown.
- **R2** — Each group of files says which locations it goes to. When a location is added, files that
  cannot be made again are on, and the rest are off.
- **R3** — Each location shows its drive's free space, what is backed up, what is waiting, and what
  is wrong.
- **R4** — An unplugged drive holds nothing up, nothing is ever written in its place, and it is
  caught up when it is back, under another letter too.
- **R5** — Restore puts back files the server has lost, and never replaces a good one.
- **R6** — A rebuilt server can take over a backup that is there already.
- **R7** — A deleted or replaced file stays in the backup for 30 days. One that went to stay within
  a limit goes from the backup too.
- **R8** — Only the MARP that manages a server may see its folders or choose locations. Every MARP
  chooses which of its own files go there.
- **R9** — It works on Windows and Linux, and for MARP's built-in file server.

## Open assumptions

- [x] **A1 · cross-repository integration · blocking** — answered 2026-12-30: nothing talks to Google.
  Google Drive is a drive that is chosen like any other.
- [x] **A2 · behavioural** — `MARP_FILES_COPY_DIR` goes. Nobody had it set.

## Not covered

MARP's database, which is not on the file server.
