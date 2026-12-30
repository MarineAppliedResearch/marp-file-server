# MARP File Server

<!-- marp:brand start -->
<!-- Canonical source: MARP/README.md. Do not edit this block in a component repository;
     edit it here and run `marp harness sync`. -->

<p align="center">
  <strong>MARP</strong> is the Marine Analysis and Reporting Platform. It carries an ocean
  survey from the video a dive brings home through to the science: annotation, review,
  machine-learning assistance, processing and reporting, on a platform an organisation
  hosts for itself.
</p>

<p align="center">
  <a href="https://github.com/MarineAppliedResearch/MARP">Umbrella</a> &middot;
  <a href="https://github.com/MarineAppliedResearch/MARP_API">API</a> &middot;
  <a href="https://github.com/MarineAppliedResearch/marp-video-player">Video player</a> &middot;
  <a href="https://github.com/MarineAppliedResearch/marp-inference-worker">Inference worker</a> &middot;
  <a href="https://github.com/MarineAppliedResearch/marp-jellyfin">Video server</a>
</p>
<!-- marp:brand end -->

<p align="center">
  Stores MARP's files: survey pictures, map tiles, training datasets, models and more.<br>
  MARP decides what is kept, where, and for how long.
</p>

<p align="center">
  <img alt="Project status" src="https://img.shields.io/badge/status-internal%20production%20%7C%20active%20development-05b9c8">
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-2ea043">
  <img alt="Runtime dependencies" src="https://img.shields.io/badge/npm%20dependencies-none-2ea043">
  <img alt="License" src="https://img.shields.io/badge/license-Apache%202.0-a7ec35">
</p>

<p align="center">
  <img src="assets/readme/marp-logo.png" alt="MARP logo" width="520">
</p>

## Where it fits in MARP

MARP takes a survey from the dive video to the science. A biologist annotates the video, models find animals and habitat in it, people review what the models found, and MARP turns the result into data and maps. Every step makes files, and this server is where they are kept.

| Part of MARP | What it does | What it has to do with this server |
| --- | --- | --- |
| [MARP API](https://github.com/MarineAppliedResearch/MARP_API) | The database, the web pages and every decision | Decides what is stored here, and vouches for who is signed in |
| [Inference worker](https://github.com/MarineAppliedResearch/marp-inference-worker) | Runs and trains models on a GPU | Fetches datasets and models, and sends back results |
| [Video server](https://github.com/MarineAppliedResearch/marp-jellyfin) | Stores and streams dive video | None. Dive video stays there |
| [Video player](https://github.com/MarineAppliedResearch/marp-video-player) | Plays dive video frame by frame in the browser | None |
| **MARP File Server** | Stores every other large file | |

The [MARP umbrella repository](https://github.com/MarineAppliedResearch/MARP) sets up the whole platform and is the place to start if you are new to it.

### What it will hold

| Files | Made by | Kept |
| --- | --- | --- |
| Pictures of animals and habitat, cut from the video | MARP | Can be made again |
| Map tiles | Map services | Can be fetched again |
| Training datasets | MARP | Until deleted |
| Trained models | GPU workers | Forever |
| Model results and training checkpoints | GPU workers | Results forever, checkpoints for a while |
| Raw files from the ROV | Biologists | Forever |
| Species pictures | Biologists | Forever |

### Where it is up to

The server works, with size limits set from MARP. Map tiles are the first of MARP's own files to move here, and the rest follow one kind at a time. The plan and the reasons behind it are in [MARP#40](https://github.com/MarineAppliedResearch/MARP/issues/40).

## What it does

- **Holds MARP's files on their own server,** so the MARP API does not have to. It is built so that one MARP can use several.
- **Runs on Windows and on Linux,** as the same program.
- **Uses MARP's sign-in.** There are no separate accounts and no expiring links. Signing out of MARP reaches this server within 30 seconds.
- **Checks every upload.** A file that arrives cut short is refused, and so is one that does not match the sha256 sent with it.
- **Carries on after a broken connection.** A large upload picks up where it stopped, even after either side restarts.
- **Keeps originals for good.** Files that cannot be made again, such as raw ROV files and models, are never removed to save space, and a size limit on them is refused. They can have a second copy on another disk.
- **Keeps to the limits MARP sets.** Files that can be made again, such as map tiles, may have a size limit, alone or shared between kinds. Past it, the oldest or least viewed go until 90% of it is used, and MARP can ask which ones went. The disk space is given back within minutes. While files pour in without a pause, it can run about a gigabyte behind.
- **Looks after itself.** If the storage engine stops, it is started again.

## Getting started

Needs Node 22 or later. There is nothing to install with npm.

```bash
cp .env.example .env        # then fill in the three values it asks for
npm run engine:install      # fetches the storage engine and checks it is genuine
npm start
```

The three values are:

| Setting | What it is |
| --- | --- |
| `MARP_URL` | The address of your MARP |
| `MARP_FILES_KEY` | A long random key that MARP and this server share |
| `MARP_FILES_DATA` | The folder to keep the files in |

`.env.example` explains the rest. In development this server runs on the same computer as MARP. In production it has its own, and then it needs a certificate; it will not listen on the network without one.

MARP must be a version that answers `GET /api/v2/auth/principal`, which is how this server asks who somebody is.

## The API

A running file server documents itself, the way MARP does. No sign-in is needed.

| Address | What is there |
| --- | --- |
| `/api-docs` | Every request, who may make it, what to send and what comes back |
| `/openapi.json` | The same, for programs |
| `/developer-docs` | How the code is put together |

They are drawn from the code that answers the requests, so they always match the version that is running.

What the API covers:

- **Files:** store, fetch whole or in part, delete, list, and ask about or delete thousands at once.
- **Uploads:** send a large file in as many goes as it takes, and carry on after a broken connection.
- **Kinds and limits:** what is kept for good, what has a size limit, and which files were removed to stay within one.
- **The server:** its disk, its storage engine and its second copies.

## Second copies

Set `MARP_FILES_COPY_DIR` to a folder on another disk, and every file that is kept for good is copied there as soon as it is stored. They are ordinary files in ordinary folders. A file MARP deletes or replaces keeps its old copy for 30 days.

| Command | What it does |
| --- | --- |
| `npm run copies -- check` | Reads every copy and checks it is undamaged |
| `npm run copies -- restore` | Puts back files the server no longer has, such as after a lost disk |
| `npm run copies -- deleted` | Lists what was deleted or replaced lately |
| `npm run copies -- restore-deleted <kind> <path>` | Puts one of those back |
| `npm run copies -- adopt` | Gives the folder to this server, after it has been rebuilt |

## Starting with the computer

```bash
npm run service -- install    # as an administrator on Windows, with sudo on Linux
npm run service -- status
npm run service -- remove     # no files are touched
```

It starts with the computer, without anybody signing in, and starts again if it ever stops. It runs as whoever installed it. Its log is `server.log` in the data folder.

## Backups

Files that can be made again need no backup. For the rest, set up second copies.

To back up everything instead, copy the whole data folder with the server stopped. The list of files and their contents are kept separately inside it, and neither is any use without the other.

## Built on

The storage engine is [SeaweedFS](https://github.com/seaweedfs/seaweedfs), used unchanged under the Apache 2.0 licence. It runs hidden behind this server and cannot be reached from the network. See [NOTICE](NOTICE).
