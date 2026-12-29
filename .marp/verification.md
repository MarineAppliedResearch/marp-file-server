# Verification — MARP#40, first version

## What each test proves

| Requirement | Test | Tier | Proves |
| --- | --- | --- | --- |
| R1 | CI on both systems; `engine.test.js` build choice | engine | The same commands work on Windows and Linux |
| R2 | `engine.test.js` a download that is not the pinned file | unit | A wrong engine is never unpacked |
| R3 | `engine.test.js` command line; `files.test.js` engine refuses anyone | unit, engine | Loopback only, no reporting, no unsigned request |
| R4 | `files.test.js` stores/fetches/deletes, awkward names, lists | engine | The whole life of a file through our own API |
| R5 | `files.test.js` a download can carry on from the middle | engine | A range of a multi-part file is byte for byte right |
| R6 | `files.test.js` damaged upload, broken-off upload | engine | Neither replaces nor leaves anything, small or large |
| R7 | `auth.test.js`; `files.test.js` who may do what | unit, engine | 30 seconds, and every caller against every action |
| R8 | `recovery.test.js` | engine | Crash, killed server, leftover engine, shared folder |
| R9 | `large.test.js` | by hand | 5.2 GB in and out, same sha256 |
| R10 | `npm run speed` | measurement | Cost against the engine alone |
| R1 | `small-disk.test.js` | engine | Eight kinds of file fit where the engine's defaults had room for one |

## Requirements with no test

None. R9 and R10 are run by hand: one needs the disk, the other is a number, not a pass.

## Edge cases

- A folder already used by a live server is refused, and that server is not disturbed. The
  first draft deleted its running file; a test caught it.
- A process number reused by a stranger is not stopped.
- A stored web page cannot run as part of MARP.
- MARP being down is reported as that, and is not remembered as a refusal.

## Known gaps

- MARP is a stand-in in these tests. The real one is checked by hand below.
- Two computers, and a full disk for real, are not covered.
- Damage to a file on the disk after it was stored is not looked for.
- Space left by deleted files comes back by the engine's own clean-up, which is not tested.

## Manual steps

1. Start MARP with the `principal` address, and this server with `MARP_URL` pointing at it.
2. Sign in to MARP and fetch a file with that sign-in: 200.
3. Sign out and fetch it again after 30 seconds: 401.

---

## Results

2026-12-29, on Windows, before the first run on GitHub.

- `npm test`: 22 passed, 0 failed.
- `npm run test:engine`: 12 passed, 0 failed, 29 seconds.
- `npm run test:large`: passed. 5.2 GB stored at 534 MB a second and fetched at 473, same sha256.
- `npm run speed`, 32 requests at once:

| | Through this server | Straight to the engine |
| --- | --- | --- |
| Small pictures stored a second | 4,847 | 12,003 |
| Small pictures fetched a second | 5,706 to 5,936 | 16,090 to 17,313 |

  A page of 60 pictures, six at a time: about 1 ms each.
- By hand against a real MARP: signed in 200, nobody 401, a made-up token 401, a person storing
  403, and 401 about 30 seconds after signing out.

First run on GitHub, 2026-12-29: Linux passed. Windows failed 8 of 12 engine tests, because its
small disk had no room for a second kind of file. Fixed by claiming less space for each kind;
`small-disk.test.js` failed before the fix and passes after it. After it, on Windows here:
22 and 13 passed, and the file over 5 GB passed again.

Second run on GitHub, same day: Windows and Linux both passed all 22 and 13.
