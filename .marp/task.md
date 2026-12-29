---
task: MarineAppliedResearch/MARP#40
repos: [marp-file-server, marp-api]
status: implementing
needs: []
---

## Goal

MARP keeps its map tiles on the file server, within the size limit set on MARP's admin page.

## Requirements

- **R1** — A kind of file may have a size limit, set by MARP. Past it the oldest files are
  removed until 90% of it is used. A lowered limit applies at once.
- **R2** — A kind with no limit never loses a file by itself.
- **R3** — The disk space of removed files is given back.
- **R4** — Limits, counts and order survive a restart.
- **R5** — With a file server set up, MARP stores tiles there and none on its own disk. Without
  one, MARP keeps them itself, as before.
- **R6** — Maps keep working while the file server is down.
- **R7** — MARP's admin page has a File storage section: the file server's state and free space,
  and the tile limit.
- **R9** — With a public address set for the file server, MARP points browsers at it instead of
  passing tiles on. The map addresses do not change.
- **R8** — Tiles already kept can be copied over, and each copy is checked.

## Open assumptions

- [x] **A1 · behavioural · blocking** — answered 2026-12-29: tiles go round-robin, the oldest
  stored first, to the limit MARP already has a setting for.
- [x] **A2 · product/UI · blocking** — answered 2026-12-29: file server settings go in a file
  storage section on MARP's admin page.
- [x] **A3 · architectural · blocking** — answered 2026-12-29: browsers go on asking MARP, and MARP
  passes the file on. Sending straight from the file server must also be available, for when it
  has its own port and certificate.

## Status

- **Gate:** implementing
