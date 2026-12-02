<p align="center">
  <img src="resources/icon.png" alt="jobpilot" width="104">
</p>

<h1 align="center">jobpilot</h1>

<p align="center"><b>English</b> ｜ <a href="README.zh-CN.md">简体中文</a></p>

<p align="center">
  <a href="https://github.com/aaronzyf/jobpilot/stargazers"><img src="https://img.shields.io/github/stars/aaronzyf/jobpilot?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/aaronzyf/jobpilot/commits/main"><img src="https://img.shields.io/github/last-commit/aaronzyf/jobpilot?style=flat-square" alt="Last commit"></a>
  <a href="https://github.com/aaronzyf/jobpilot/commits/main"><img src="https://img.shields.io/github/commit-activity/m/aaronzyf/jobpilot?style=flat-square" alt="Commit activity"></a>
  <a href="https://hits.sh/github.com/aaronzyf/jobpilot/"><img src="https://hits.sh/github.com/aaronzyf/jobpilot.svg?view=today-total&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDI0IDEwMjQiIHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiPgogIDxyZWN0IHg9IjAiIHk9IjAiIHdpZHRoPSIxMDI0IiBoZWlnaHQ9IjEwMjQiIHJ4PSIyMzIiIGZpbGw9IiM3MTMzZWEiLz4KICA8IS0tIOaPj%2Bi%2BueeahOe6uOmjnuacuu%2B8jOWwluerr%2BacneWPs%2BS4iu%2B8m%2BS4i%2BaWueS4gOmBk%2Ba1hee0q%2BW8p%2Be6v%2BihqOekuui1t%2Bmjnui9qOi%2FuSAtLT4KICA8ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSgyMzggMjc2KSBzY2FsZSgyMS42KSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIgogICAgIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTIyIDIgTDE1IDIyIEwxMSAxMyBMMiA5IFoiLz4KICAgIDxwYXRoIGQ9Ik0yMiAyIEwxMSAxMyIvPgogIDwvZz4KICA8cGF0aCBkPSJNMzE0IDgzMCBRNTExIDk1OCA3MDggODMwIiBmaWxsPSJub25lIiBzdHJva2U9IiNiYzliZmYiCiAgICAgICAgc3Ryb2tlLXdpZHRoPSIzMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8%2BCjwvc3ZnPgo%3D)" alt="Hits"></a>
</p>

A desktop job-hunting assistant that keeps job discovery, match scoring, application tracking, correspondence and interview invitations in one place.

No account and no subscription: bring your own model endpoint and everything stays on your own machine.

**Website** → [jobpilot product site (English)](https://aaronzyf.github.io/jobpilot-website/en/)

## Features

- **Overview** — 7-day trends for jobs discovered, matched, applied and replied, plus today's discovery breakdown
- **Sidebar** — Collapses to an icon rail with counts as badges and sources told apart by brand colour; the collapsed state is remembered
- **Job pool** — Filter by source and job direction (directions are read from the resume's stated intent, so one resume can map to several), plus work mode, region, employment type, posting age and match score. Every filter runs in SQL. Supports favourites and custom views
- **Applications** — Status, resume snapshot and email body are recorded, so each application keeps a full trail
- **Messages** — Correspondence archived per job, with unread markers and inline replies
- **Interviews** — Round, time, format, interviewer and status, available as a list, a week view or a month view; the detail pane switches between the scheduled interview, the correspondence and the job info without leaving the page
- **Candidates** — Several resumes, each with its own match results; clicking a resume filename previews the parsed text
- **Settings** — Model endpoint and per-scene models, theme, interface language and text size, job sources and local data; the About panel shows the version, the platform and an update entry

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
pnpm icons        # regenerate resources/icon.* from icon.svg
```

## Tech stack

Electron, React, TypeScript, Tailwind CSS, SQLite (better-sqlite3) and Drizzle ORM. The horizontal lanes of the interview calendar are virtualised with `@tanstack/react-virtual`. Runs on macOS and Windows.

## Data storage

Everything lives in a single SQLite file in the OS user data directory, with tables created on first launch. Resume text and correspondence never leave the machine.

Settings → Data keeps the path visible and offers a one-click backup, a CSV export of the job pool and an `.ics` export of scheduled interviews.

## Model endpoint

The app does not ship a bundled model service. Under Settings → Model, pick "Configure your own endpoint" and fill in a base URL, an API key and the model names per scene — anything speaking the OpenAI chat-completions protocol works.

Keys are encrypted through the system keychain rather than stored as plain text in the database. Without an endpoint, model-dependent actions state that they are unconfigured instead of pretending to run.

## Status

Early development. The interface and the local data path are complete and usable. Job scraping covers the V2EX Jobs node end to end: public posts are fetched, parsed into a normalised job shape, and stored together with the original text so the extraction can be re-run. Other sources, scheduled refresh, resume parsing, model calls and mail delivery are not wired up yet; the interface explains what is missing and what to do next instead of pretending otherwise.

## Support

If this project saves you some time, a tip is welcome — but it is never expected, and nothing in the app is gated behind it.

<table>
  <tr>
    <td align="center" valign="top">
      <img src="docs/donate/wechat-reward.jpg" width="230" alt="WeChat reward code"><br>
      <sub>WeChat — scan from inside WeChat;<br>other scanner apps cannot open it</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/donate/alipay-qr.jpg" width="230" alt="Alipay code"><br>
      <sub>Alipay — scan from inside Alipay;<br>other apps cannot open it</sub>
    </td>
    <td align="center" valign="top">
      <img src="docs/donate/usdt-trc20.jpg" width="230" alt="USDT on TRON"><br>
      <sub>USDT · TRON (TRC20)</sub>
    </td>
  </tr>
</table>

USDT address — TRON (TRC20) only, a transfer on any other network cannot be recovered:

```
TTAKbHrPGPXXab8rUZL1HsGp5noxvs4zb6
```
