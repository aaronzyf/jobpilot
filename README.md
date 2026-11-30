# jobpilot

**English** ｜ [简体中文](README.zh-CN.md)

A desktop job-hunting assistant that keeps job discovery, match scoring, application tracking, correspondence and interview invitations in one place. By default everything stays on your own machine.

## Features

- **Overview** — 7-day trends for jobs discovered, matched, applied and replied, plus today's discovery breakdown
- **Sidebar** — Collapses to an icon rail with counts as badges and sources told apart by brand colour; the collapsed state is remembered
- **Job pool** — Filter by source and job direction (directions are read from the resume's stated intent, so one resume can map to several), plus work mode, region, employment type, posting age and match score. Every filter runs in SQL. Supports favourites and custom views
- **Applications** — Status, resume snapshot and email body are recorded, so each application keeps a full trail
- **Messages** — Correspondence archived per job, with unread markers and inline replies
- **Interviews** — Round, time, format, interviewer and status, available as a list, a week view or a month view; the detail pane switches between the scheduled interview, the correspondence and the job info without leaving the page
- **Candidates** — Several resumes, each with its own match results; clicking a resume filename previews the parsed text
- **Settings** — Model mode and per-scene models, theme, interface language and text size, job sources and local data; the About panel shows the version, the platform and an update entry
- **Account** — Display name, email binding, signed-in devices and account deletion

## Screenshots

Dark theme with sample data. The interface ships in Chinese and English, with light and dark themes.

<table>
  <tr>
    <td><img src="docs/screenshots/dashboard.png" alt="Overview" width="420"></td>
    <td><img src="docs/screenshots/jobs.png" alt="Job pool" width="420"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/messages.png" alt="Messages" width="420"></td>
    <td><img src="docs/screenshots/interviews.png" alt="Interviews" width="420"></td>
  </tr>
</table>

## Getting started

Requires Node.js and pnpm.

```bash
pnpm install
pnpm dev          # start the app
pnpm typecheck    # type check
pnpm build        # build into src/apps/desktop/out
```

## Tech stack

Electron, React, TypeScript, Tailwind CSS, SQLite (better-sqlite3) and Drizzle ORM. The horizontal lanes of the interview calendar are virtualised with `@tanstack/react-virtual`. Runs on macOS and Windows.

## Data storage

Data lives in exactly one place, chosen under Settings → Data and storage:

- **Local database** — the default. A single SQLite file in the OS user data directory, with tables created on first launch. Fully offline; resume text and correspondence never leave the machine.
- **Cloud storage** — Data lives under your signed-in account and the client keeps no local copy. Sign in on another machine and it is already there, but a connection is required.

The two modes are mutually exclusive, and switching is a bulk move rather than dual writes. Device-level settings such as theme, interface language and model keys always stay local and never follow the storage mode.

## Status

Early development. The interface and the local data path are complete and usable. Job scraping, resume parsing, model calls and mail delivery depend on external services and are not wired up yet; the interface explains what is missing and what to do next instead of pretending otherwise.
