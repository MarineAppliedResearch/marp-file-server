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

## What it does

- **Holds MARP's files on their own server,** so the MARP API does not have to. One MARP can use several.
- **Runs on Windows and on Linux,** as the same program.
- **Uses MARP's sign-in.** There are no separate accounts and no expiring links.
- **Checks every upload.** A file that arrives damaged is refused.

Dive video is not kept here. That stays on the MARP video server.

The first version is being built on its own branch.

## Built on

The storage engine is [SeaweedFS](https://github.com/seaweedfs/seaweedfs), used unchanged under the Apache 2.0 licence. It runs hidden behind this server and cannot be reached from the network. See [NOTICE](NOTICE).
