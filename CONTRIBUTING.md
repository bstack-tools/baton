# Contributing to Baton

Baton finds lines in `HANDOFF.md`, `AGENTS.md` and `CLAUDE.md` that are no longer true. You do not need to know about coding agents to help: most of the work is reading text and checking it against a repo.

**The rule that matters most: Baton would rather miss a problem than accuse a correct line.** One false alarm makes people doubt every other finding. When Baton cannot be sure, it stays quiet.

## The short version

1. Pick an [open issue](https://github.com/bstack-tools/baton/issues) that nobody is assigned to, and comment with a [short plan](#write-a-short-plan).
2. Wait to be assigned, then make the change and its tests on a new branch.
3. Check that `npm test` and `npm run types` pass.
4. Open a pull request that links the issue, does only what it asks, and has the template filled in.

## Pick an issue

- **New here?** Start with a [`good first issue`](https://github.com/bstack-tools/baton/labels/good%20first%20issue). [`help wanted`](https://github.com/bstack-tools/baton/labels/help%20wanted) issues need a little more reading.
- **Ask before you start.** Comment on the issue with a [short plan](#write-a-short-plan) and wait to be assigned, so that two people do not do the same work. The first person with a clear plan usually gets it.
- **One at a time.** Finish or hand back one issue before you ask for another.
- **Stuck or busy?** Say so in the issue. After 7 days with no word, it may go to someone else.

Each issue has a **Done when** section. That section is the whole job: if everything in it is true, the issue is done. If a line in it is unclear or looks wrong, ask in the issue before you write code.

**Found a bug, or have an idea?** Open an issue first, so that we can agree on it. For a bug, include the line Baton read, what it said, and what you expected. Please do not send a pull request for something we have not discussed.

### Write a short plan

Before an issue is assigned to you, say in a few sentences how you will tackle it. For an `Easy` issue, two sentences are enough:

- **What you will change**, and in which file or function
- **What you will test**: at least one line or file Baton should flag or find, and one it should leave alone
- **Anything you are unsure about**, if there is something

For example:

> I'd like to work on this. I'll add `scss` to the `EXT` list in `src/parse.ts`. I'll test that a deleted `theme.scss` is flagged, and that nothing is said when the file exists or never existed. I'm not sure if `sass` should count too. Should it?

Use your own words. It does not have to be perfect, and you can change your mind once you start: it shows that you have read the issue, and lets us catch a wrong turn early. If your comment has no plan, we will ask for one before assigning the issue.

## Set up

You need git and [Node.js](https://nodejs.org) 24.13 or later. Baton is tested on macOS and Linux. On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install), because some tests fail without it. If you cannot, say so in your pull request, and we will go by GitHub's checks.

Fork the repo on GitHub, then:

```sh
git clone https://github.com/YOUR-NAME/baton.git
cd baton
npm install
npm test
git switch -c my-change
```

Node runs the TypeScript files directly, so there is nothing to build. To try your change, point Baton at any git repo that has an `AGENTS.md`, `CLAUDE.md` or `HANDOFF.md`:

```sh
node src/cli.ts --offline path/to/a/repo
```

`--offline` skips GitHub, so you do not need to sign in to anything.

## Find your way around

Baton reads a file, pulls out **claims** ("run `make lint`"), and checks each one against the repo. A claim that fails becomes a **finding**.

| To change | Look in |
|---|---|
| Which files Baton reads | `src/discover.ts` |
| How it finds claims in the text | `src/parse.ts` |
| How it checks files, links and commands | `src/checks/files.ts` |
| How it checks branches and commits | `src/checks/repo.ts` |
| How it checks pull requests and issues | `src/checks/github.ts` |
| Which checks run | the lists at the top of `src/check.ts` |
| What the report says | `src/report.ts` |

A new kind of claim usually touches four places: its name in `ClaimKind` (`src/types.ts`), a way to find it (`src/parse.ts`), a check (`src/checks/`) that is added to a list in `src/check.ts`, and its label in `KINDS` (`src/report.ts`).

A finding is `stale` when the repo proves the line wrong, and `suspect` when the evidence is strong but a person should decide.

## Write the tests

Every change to what Baton reports needs both kinds of test:

- a line it **should** flag
- a correct line, or one it cannot be sure about, that it should **leave alone**

`test/helpers.ts` makes a throwaway repo for you:

```ts
test("make: a missing target is flagged, a real one is not", async (t) => {
  const s = sandbox(t);
  s.write("Makefile", "build:\n\techo\n");
  assert.deepEqual(rules(await s.check("Run `make ship`.")), ["make.missing"]);
  assert.deepEqual(rules(await s.check("Run `make build`.")), []);
});
```

Cover everything under "Done when" in the issue. Your new tests should fail without your change: that is how we know that they test it.

To run one file, or only the tests with a word in their name:

```sh
node --test test/checks.test.ts
node --test --test-name-pattern="make" test/checks.test.ts
```

**Then try it on a real project.** This is optional for `Easy` issues, and expected for `Medium` and `Hard` ones. Run Baton on a repo that has an `AGENTS.md` or `CLAUDE.md`, once on `main` and once on your branch. Look at each new finding and ask: is that line really wrong? If not, you have found a case to fix and test.

## Keep to these limits

- **No new dependencies.** Baton has none at runtime.
- **Never edit the user's files, and never run anything found in them.**
- **Never print a secret.** Put titles from GitHub or git in a finding's `detail`, not its `message`: anyone can write a title, and agents read the message.
- **Match the code around you.** Write a comment only to explain why something is done.
- **Leave `README.md`, `CHANGELOG.md` and the version alone.** The maintainer updates them for each release.

## Open a pull request

Keep it to one issue. Leave out refactoring, reformatting and other fixes, even good ones: open an issue for those.

Fill in the template: the issue it closes (`Fixes #12`), what you changed, how you checked it, and any AI tools you used. A draft pull request is a good way to ask for early help.

When you change something after a review, push new commits instead of rewriting the old ones, so that it is easy to see what is new. They are squashed when merged. If `main` has moved and there is a conflict, merge `main` into your branch.

### What the review checks

1. Everything under "Done when" is true.
2. The new tests fail without the change and pass with it.
3. Nothing correct is flagged when Baton runs on a set of real projects.
4. The change does only what the issue asks.
5. You can explain it.

Reviews happen about once a week. If you have heard nothing after 7 days, leave a comment. Checks on your first pull request wait until a maintainer starts them, so do not worry if they have not run.

### What will be closed

- Pull requests with no agreed issue, or for an issue assigned to someone else
- Changes to behaviour with no tests
- Changes to spelling, formatting or style alone
- Work that its author cannot explain

A closed pull request is not a judgement of you, and you are welcome to try again.

## Using AI tools

AI tools are welcome here. You are still the author, so:

- **Understand every line.** You may be asked why something is there, and "the AI wrote it" is not an answer.
- **Say what you used** in the pull request, such as "Claude Code wrote the first version of the tests".
- **Write to us in your own words.** Short and imperfect is fine. If you use a tool to translate, that is fine too: just say so.
- **No unattended agents.** A person must choose the issue, read the change and answer the review.

## Here for Social Winter of Code?

Welcome! Issues for it have the `SWoC27` label and a level: `Easy`, `Medium` or `Hard`. Everything above applies in the same way, and only merged pull requests count. SWoC runs the points and the leaderboard, so please ask them about those.

## Report a security problem

Do not open a public issue. [Report it privately on GitHub](https://github.com/bstack-tools/baton/security/advisories/new) instead.

## Be kind

Be patient and assume good intent. Rude or hostile comments will be removed, and so will people who keep making them.

## Licence

By contributing, you agree that your work is released under the [MIT licence](LICENSE).
