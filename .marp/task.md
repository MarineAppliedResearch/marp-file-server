---
task: MarineAppliedResearch/MARP#40
repos: [marp-file-server]
status: implementing
needs: []
---

## Goal

MARP's files can live on their own server instead of inside the MARP API. This first version
stores, fetches and deletes files safely on Windows and Linux. MARP does not use it yet.

## Requirements

- **R1** — One command starts the server and its storage engine, on Windows and on Linux.
- **R2** — The engine is fetched as a pinned version and refused if its fingerprint is wrong.
- **R3** — Nothing but this server can reach the engine, and the engine reports nothing to its makers.
- **R4** — MARP, and GPU workers where MARP allows it, can store and delete files through this
  server's own API. Only MARP can list them.
- **R5** — Part of a file can be fetched, so a large download can carry on after a break.
- **R6** — An upload that arrives damaged is refused, and never replaces a good file.
- **R7** — Anybody signed in to MARP can fetch any file with no second sign-in. Everybody else is
  refused.
- **R8** — If the engine stops, it is started again. If this server was killed, the next start
  clears up the engine it left behind.
- **R9** — Files larger than 5 GB work.
- **R10** — The cost of going through this server is measured.

## Open assumptions

- [x] **A1 · architectural · blocking** — answered 2026-12-29: our own server with an unchanged
  engine hidden inside, not a renamed copy of its code.
- [x] **A2 · environment · blocking** — answered 2026-12-29: it must run on Windows or Linux.
- [x] **A3 · security/permissions · blocking** — answered 2026-12-29: signed in to MARP is signed
  in to the file server. No expiring links.
- [x] **A4 · security/permissions · blocking** — answered 2026-12-29: MARP and GPU workers may
  store and delete. MARP says, for each kind of file, whether workers may; so a worker cannot
  delete, say, species pictures.
- [x] **A5 · security/permissions · blocking** — answered 2026-12-29: anybody signed in to MARP may
  fetch any file.
- [x] **A6 · behavioural · blocking** — answered 2026-12-29: a sign-in is remembered for at most 30
  seconds, so signing out of MARP reaches the file server within that.

## Decisions

- **2026-12-29** — No npm dependencies.
- **2026-12-29** — Size limits and removing old files are the next piece, not this one.

## Plan

1. Fetch, check and unpack the engine.
2. Start it locked down, watch it, stop it.
3. The API over it, with sign-in.
4. Tests on both systems, then the speed measurement.

## Acceptance criteria

Both test tiers pass on Windows and Linux.

## Status

- **Gate:** implementing
