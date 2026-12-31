<div align="center">

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/media/hero-mobile-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/media/hero-mobile-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/hero-dark.webp">
  <img src="docs/media/hero-light.webp" width="100%" alt="bstack Baton. Catch the handoff that went stale. On a running track, one runner hands over Dash, a winking relay baton, to the next. Dash waves a flag that says stale and holds up HANDOFF.md: the branch feat/checkout was merged and deleted, npm run lint does not exist, and npm test is still there.">
</picture>

<br>

**Baton finds the lines in your handoffs that are no longer true, before your coding agent relies on them.**<br>
It checks `HANDOFF.md`, `AGENTS.md` and `CLAUDE.md` against git and GitHub.

<br>

[**Install**](#install) &nbsp;·&nbsp; [**See it work**](#the-first-thing-your-agent-reads-may-be-wrong) &nbsp;·&nbsp; [**What it checks**](#what-it-checks) &nbsp;·&nbsp; [**Commands**](#commands)

<p>
  <a href="https://github.com/bstack-tools/baton/releases/latest"><img src="https://img.shields.io/github/v/release/bstack-tools/baton?style=flat&amp;color=0B1E4A&amp;label=release" alt="Latest release"></a>
  <a href="https://github.com/Brendan-Lim/homebrew-tap"><img src="https://img.shields.io/badge/Homebrew-baton-FBB040?style=flat&amp;logo=homebrew&amp;logoColor=white" alt="Install with Homebrew"></a>
  <a href="#install"><img src="https://img.shields.io/badge/macOS_%2B_Linux-55677D?style=flat" alt="Runs on macOS and Linux"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-2ea44f?style=flat" alt="MIT licence"></a>
  <a href=".github/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/bstack-tools/baton/ci.yml?branch=main&amp;event=push&amp;style=flat&amp;label=tests&amp;logo=githubactions&amp;logoColor=white" alt="Test status on main"></a>
</p>

<sub>Free and open source &nbsp;·&nbsp; Tested on 1,000+ public repos &nbsp;·&nbsp; Reads only &nbsp;·&nbsp; No AI in the check &nbsp;·&nbsp; No dependencies</sub>

</div>

<br>

## The first thing your agent reads may be wrong

A new session starts by reading the handoff. It says the work is on `feat/checkout`. That branch was merged and deleted last week. Your agent believes the file, and you find out an hour later.

**Baton checks the file first.** It names the line, what it claims, and what git or GitHub says instead.

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/media/checked-mobile-dark.webp">
  <source media="(max-width: 600px)" srcset="docs/media/checked-mobile-light.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/checked-dark.webp">
  <img src="docs/media/checked-light.webp" width="100%" alt="A handoff with four claims. The branch it names was merged and deleted, the working tree it calls clean has a changed file, the file it points to was removed, and the lint script it tells you to run does not exist.">
</picture>

<details>
<summary><b>The same check in a terminal</b></summary>

```text
$ baton
HANDOFF.md:1  stale    branch.missing  Branch feat/checkout is gone. It was merged in 35b1471 and deleted.
HANDOFF.md:1  stale    tree.dirty      This says the working tree is clean, but 1 path changed: src/cart.js.
HANDOFF.md:5  stale    path.missing    src/old-tax.js was removed in fbe9a75 (2026-12-27).
HANDOFF.md:6  stale    script.missing  No package.json here has a "lint" script, so `npm run lint` fails.
```

</details>

| Result | Meaning |
|---|---|
| `stale` | Git or GitHub contradicts the line |
| `suspect` | Strong evidence, but you decide |
| `not checked` | A check could not run, so do not read it as a pass |

<br>

## Install

With Homebrew, on macOS or Linux:

```sh
brew install Brendan-Lim/tap/baton
baton setup
```

Or with npm, if you have Node.js 24.13 or later and git:

```sh
npm install --global https://github.com/bstack-tools/baton/releases/download/v0.1.0/bstack-baton-0.1.0.tgz
baton setup
```

The GitHub checks also need the [`gh`](https://cli.github.com) command, signed in. From a checkout, use `npm install -g .`.

`baton setup` adds Baton to Claude Code and Codex, whichever you have. In Codex, also type `/hooks` and trust Baton's two hooks, because Codex skips new hooks until you do.

From then on it runs by itself, when a session starts and when your agent reads or changes a handoff:

1. **Nothing wrong?** It says nothing.
2. **Something out of date?** Your agent tells you, and asks before fixing it.
3. **Already said?** Each problem comes up once per session.

It also stays quiet in scripted runs (`claude -p`, `codex exec`). `baton setup --remove` takes it out again.

<details>
<summary><b>What setup changes</b></summary>

It adds two hooks to your user settings (`~/.claude/settings.json` and `~/.codex/hooks.json`) and keeps everything else there. Name one agent to leave the other alone: `baton setup codex`. Run it again if you move Baton or change how Node is installed.

</details>

<br>

## Commands

| Command | What it does |
|---|---|
| `baton` | Check this repo |
| `baton ../shop` | Check another repo, or one file |
| `baton all ~/code` | Check every repo under a folder |
| `baton brief` | Print the repo's real state, to paste into a handoff |
| `baton setup` | Add it to Claude Code and Codex |

Add `--offline` to skip GitHub, `--notes` for low-priority notes, `--skip NAME` to leave out a folder, and `--json` for scripts. It exits 1 when something is stale.

<br>

## What it checks

- **Branches and commits:** gone, merged (squash merges too), no longer the latest, or "local only" after a push.
- **Pull requests and issues:** described as open after they merged, "no PR yet" when there is one, and "no replies yet" when someone has answered.
- **Files and commands:** paths that were deleted or moved, scripts and make targets that do not exist, and broken links.
- **The text itself:** numbers that disagree, finished work under a "to do" heading, overdue checkboxes, and lines that look like secrets.

<br>

## It would rather miss one than accuse wrongly

One false alarm makes you doubt the next ten findings. So Baton speaks up only when the repo changed **after** the line was written. A missing file counts only when git shows it was deleted. Old log entries and finished sections count as history. Age alone is never "stale".

**Tested on more than 1,000 public repos.** It found dead commands, deleted files and broken links in the agent files of popular projects. Each kind of false alarm we met on the way is now a test.

To silence a line, put `<!-- baton:ignore -->` on it or above it. Wrap rules that should never count as out of date in `<!-- baton:durable -->` and `<!-- baton:volatile -->`.

<br>

## Your files stay yours

- **It never edits a handoff.** Your agent can offer the fix, and you say yes.
- **It never sends your handoff anywhere.** It only looks things up: the PRs and issues the file names, through your own `gh`, and the branches on your git remote.
- **It does not pass on strangers' words.** Anyone can title a pull request on a public repo, so your agent gets the number and never the title.
- **It is the same every time.** The checks are plain code, so the same repo gives the same answer.

<br>

## Development

```sh
npm install
npm test
npm run types
```

Tested on macOS and Linux. To release a version, follow [Releasing Baton](docs/releasing.md).

<br>

<div align="center">If Baton caught something for you, a star helps other people find it.<br><br><sub>MIT licence · Part of <a href="https://github.com/bstack-tools">bstack</a>, small tools for working with coding agents · Built by <a href="https://github.com/Brendan-Lim">Brendan Lim</a></sub></div>
