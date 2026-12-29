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

<table width="100%">
  <tr>
    <td align="center" bgcolor="#03101f">
      <br>
      <img src="assets/marp-logo.png" alt="MARP logo" width="430">
      <br><br>
    </td>
  </tr>
</table>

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
- **Keeps originals for good.** Files that cannot be made again, such as raw ROV files and models, are never removed to save space, and a size limit on them is refused.
- **Keeps to the limits MARP sets.** Files that can be made again, such as map tiles, may have a size limit. Past it the oldest files are removed until 90% of it is used, and the disk space is given back within a few minutes.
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

Every address starts with `/v1`.

| Request | What it does | Who may |
| --- | --- | --- |
| `GET /healthz` | Says whether the server is up | Anyone |
| `GET /v1/status` | Version, storage engine state, free disk space | MARP |
| `PUT /v1/kinds/{kind}` | Adds or changes a kind of file: `workersMayWrite`, `keep`, and `maxBytes` or null for no limit. A kind added without a limit is kept for good unless `keep` is false. A lowered limit applies at once. 409 for a limit on a kind that is kept, or for un-keeping one that holds files | MARP |
| `GET /v1/kinds` | Lists the kinds, with their limits and what each one uses | MARP |
| `PUT /v1/files/{kind}/{path}` | Stores a file | MARP, and GPU workers if the kind allows it |
| `GET /v1/files/{kind}/{path}` | Fetches a file, or part of one | Anybody signed in to MARP |
| `HEAD /v1/files/{kind}/{path}` | Size, type and sha256 without the file | The same |
| `DELETE /v1/files/{kind}/{path}` | Deletes a file | MARP, and GPU workers if the kind allows it |
| `GET /v1/files/{kind}` | Lists files, a page at a time | MARP |

Send `x-marp-sha256` with an upload to have it checked on arrival. The reply always carries the sha256 of what was stored.

## Backups

Back up the whole data folder, with the server stopped. The list of files and their contents are kept separately inside it, and neither is any use without the other.

## Built on

The storage engine is [SeaweedFS](https://github.com/seaweedfs/seaweedfs), used unchanged under the Apache 2.0 licence. It runs hidden behind this server and cannot be reached from the network. See [NOTICE](NOTICE).
