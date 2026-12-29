---
task: MarineAppliedResearch/MARP#40
repos: [marp-file-server]
status: implementing
needs: []
---

## Goal

Files that cannot be made again are never removed to save space, even by a mistaken setting.

## Requirements

- **R1** — A kind of file is either kept for good, or may have a size limit. Never both.
- **R2** — A new kind is kept for good unless it is given a limit, or said not to be.
- **R3** — A kind that is kept for good and holds files stays that way. Asking for a limit is
  refused, with the reason.
- **R4** — Kinds set up before this rule go by whether they had a limit. MARP needs no change.

## Open assumptions

- [x] **A1 · scientific or data-meaning · blocking** — answered 2026-12-29: only files that can be
  rebuilt are removed for space (map tiles, thumbnails, full frames). Raw ROV files are kept.

## Status

- **Gate:** implementing
