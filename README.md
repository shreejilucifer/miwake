# Miwake 見分け

**Review the decisions a change makes, not every line of it.**

*Miwake* (mee-wah-keh) is Japanese for telling things apart.

AI agents write more code than anyone can read. Miwake reads a TypeScript or JavaScript change and shows you
what now behaves differently, one plain question at a time. Then it walks you through the rest.

![A review from start to finish: four decisions, then changed values, new code and the rest](docs/media/review.gif)

It runs on your computer, uses no AI, sends your code nowhere and never runs the code it reads.

> **Early version.** It points you to the right places, but it doesn't prove a change is safe. See [how well it works](#how-well-it-works).

## Why

This change looks like a tidy-up. It also lets revoked sessions back in.

![On the left, an ordinary diff. On the right, the question Miwake asks about it: a revoked session was refused before and is accepted now](docs/media/compare.png)

## Try it

You need [Node](https://nodejs.org) 22.18 or later, and git. In a copy of this repository:

```sh
npm install
npm run demo
```

This opens a review of a sample shop. To review your own work, make the command available and run it in any git repository:

```sh
npm link
cd ~/your-project
miwake
```

It prints a link to open in your browser. By default it compares your files with the point where your branch left main.

## A review in four steps

Every square at the top stands for changed lines. Squares clear as you go.

### 1. Decide

Something now happens in more, fewer or different cases, or a check appeared or went away. You see the actual cases,
before and after. Press **Y** if it was intended and **N** if it wasn't.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/decide-dark.png">
  <img src="docs/media/decide-light.png" alt="A decision card with a table of cases, before and after, and buttons for Intended and Not intended">
</picture>

### 2. Changed values

The same step with a different value, such as a limit, a query filter or a piece of text.

### 3. Walk through

New code as a short path: what stops it, and what it does.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/walk-dark.png">
  <img src="docs/media/walk-light.png" alt="A new function shown as a list of steps, with the conditions that stop it marked">
</picture>

### 4. Glance

Formatting, moved code, tests, docs, and anything else where no step the tool tracks has changed.

## Your answers keep protecting the code

Answers are saved in a `.decisions/` folder that you commit with your code. If a later change goes against one, the
check fails, even when the code is written differently.

![In a terminal, a decision is answered no, the code is fixed, and a later rewrite with the same mistake is caught](docs/media/protect.gif)

## Commands

| Command | What it does |
|---|---|
| `miwake` | Opens the visual review |
| `miwake check` | Prints open and broken decisions |
| `miwake decide <id> yes\|no "reason"` | Answers one from the terminal |
| `miwake export review.html` | Saves the review as one file (it contains your code) |

`--base <ref>` and `--head <ref>` choose what to compare.

`check` exits with 1 if a decision is broken or something you answered "no" to is still there. With `--strict` it also
exits with 2 while questions are open, so you can use it in CI. CI needs the full git history to find where a branch started.

## How well it works

I tested it on 85 past bug fixes in three open-source apps: Documenso, Formbricks and Papermark. For each one, did the
review of the change that last touched that code point at the function that later needed fixing?

| Where the function was shown | Fixes | Share of changed lines |
|---|---|---|
| Decide | 32% | 15% |
| Changed values | 20% | 10% |
| New code, in the walk-through | 38% | most of the rest |
| Not pointed at | 11% | |

These numbers are a first look, not proof. The tool was tuned on the same three apps, and showing the right function
doesn't mean a reviewer would spot the bug. It hasn't been compared with AI reviewers.
[How this was measured](docs/evaluation.md).

## Limits

- **One function at a time.** A changed helper is reported in the helper, not everywhere that calls it.
- **Very large changes still give too many questions.** A 4,134-line commit gave 78.
- **Some things aren't tracked as steps:** class names, styles and logging. They appear under Glance.
- **Only TypeScript and JavaScript are analysed.** Other files are listed for you to read.

[How it works](docs/how-it-works.md) has the full list.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Examples of noisy or missed decisions are the most useful thing you can send.

## License

[MIT](LICENSE)
