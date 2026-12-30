---
task: MarineAppliedResearch/MARP#40
repos: [marp-file-server, marp-api]
status: implementing
needs: []
---

## Goal

One MARP can use several file servers, for more room or to share the work, and one file server can
serve several MARPs. File servers phone home to MARP and are set up on a page in MARP.

## Requirements

- **R1** — A file server keeps a separate area for each MARP: its own key, kinds, limits, files,
  uploads and second copies. One MARP can never see, change or count another's.
- **R2** — A file server joins a MARP as a GPU worker does: given only its address, it phones home,
  appears on MARP's page, and an administrator removes one that should not be there.
- **R3** — A file server that has just joined holds nothing until an administrator uses it.
- **R4** — It phones home every few seconds with its state and disk. That can be turned off for
  each MARP, and another MARP added, from MARP's page or on the file server itself.
- **R5** — Each side remembers the other's certificate when no public authority vouches for it, as
  a worker does. Addresses are IPs and ports today and may be names later.
- **R6** — For each kind of file an administrator picks the servers, and either **spread**, each
  file on one of them, or **mirror**, each file on all of them.
- **R7** — Spread files go where there is most room. When one server is full, others are used.
- **R8** — Mirrored files are read from all of them in turn. With one down, reading and storing go
  on, and it is brought up to date when it is back, deletions included.
- **R9** — A server can be emptied onto the others, so that it can be taken away.
- **R10** — A size limit is for all the servers together when spread, and for each when mirrored.
- **R11** — A MARP and a file server joined through `.env` today go on working with no change.
- **R12** — Everything it needs is in this repository, the storage engine included. Nothing is
  downloaded when it is set up or started.

## Open assumptions

- [x] **A1 · scientific or data-meaning · blocking** — answered 2026-12-29: two MARPs on one file
  server keep separate files.
- [x] **A2 · security/permissions · blocking** — answered 2026-12-29: joining works as it does for
  GPU workers, which since 2026-12-24 is with no code.
- [ ] **A3 · security/permissions · non-blocking** — the first MARP a file server joined manages it:
  only that one may add other MARPs to it, or turn their phoning home off.
- [ ] **A4 · architectural · non-blocking** — MARP keeps no record of which server holds a file. It
  asks them, so a record can never be wrong.

## Status

- **Gate:** implementing
