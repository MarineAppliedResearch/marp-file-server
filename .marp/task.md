---
task: MarineAppliedResearch/MARP#40
repos: [marp-file-server]
status: implementing
needs: []
---

## Goal

Everything the file server itself still needs before MARP moves more of its files there.

## Requirements

- **R1** — A kind of file is either kept for good, or may have a size limit. Never both. Files
  kept for good stay that way, even through a mistaken setting.
- **R2** — Several kinds can share one limit, as thumbnails and full frames do in MARP: listed kind
  first or oldest first, and least recently viewed first within each.
- **R3** — MARP can ask which files were removed to stay within a limit, and is told when that
  record has a gap.
- **R4** — A limit holds however fast files arrive.
- **R5** — MARP can check for, or delete, thousands of files in one request.
- **R6** — A large upload carries on after a broken connection or a restart of either side. Nobody
  can fetch it until it is whole and matches its sha256.
- **R7** — Files kept for good get a second copy on another disk, as plain files. A disk that is
  away holds nothing up. A lost server can be rebuilt from the copies.
- **R8** — A file deleted or replaced by mistake can be put back for 30 days. A file that is merely
  missing is never treated as deleted.
- **R9** — It starts with the computer and again if it stops, on Windows and Linux.
- **R10** — It serves its own API reference and developer documentation, drawn from the code, as
  MARP does.

## Open assumptions

- [x] **A1 · scientific or data-meaning · blocking** — answered 2026-12-29: only files that can be
  rebuilt are removed for space (map tiles, thumbnails, full frames). Raw ROV files are kept.
- [x] **A2 · cross-repository · blocking** — answered 2026-12-29: MARP itself is not changed until
  the file server is developed.
- [ ] **A3 · behavioural · non-blocking** — every kind kept for good gets a second copy unless MARP says otherwise.
  Datasets are large, so MARP may want theirs off.
- [ ] **A4 · behavioural · non-blocking** — copies of deleted files are kept 30 days, and an unfinished upload 7.

## Status

- **Gate:** implementing
