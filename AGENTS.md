# Working on fleet

Org-wide rules (branches, PR titles and sections, linking issues) are in
[CONTRIBUTING.md](https://github.com/NexusHomeLab/.github/blob/main/CONTRIBUTING.md). They apply here. This file adds what's
specific to this repo.

## What it is

A platform for running AI agents. People describe an agent in a folder, and `fleet` runs it within the limits set there.
This repo is public and holds only the platform.

## Commands

Node 26 is required (`.nvmrc`).

| Command                  | Does                                                                   |
| ------------------------ | ---------------------------------------------------------------------- |
| `npm ci`                 | Install                                                                |
| `npm run verify`         | Formatting, types and tests. Must pass before a PR                     |
| `npm run format`         | Format everything                                                      |
| `scripts/check-image.sh` | Build the container image and try it. Needs Docker, and port 4100 free |

Node runs the TypeScript in `src/` directly, so there's no build step. Tests sit next to the code as `name.test.ts`.

## Rules that are easy to break

- **No agents in this repo,** not even a sample. Tests make the folders they need in a temporary directory.
- **No real data,** network details, hostnames or keys in code, tests, issues or PRs.
- **No behaviour of our own.** `fleet` adds nothing to an agent's instructions and has no default model, tools or personality.
- **Limits are enforced outside the model.** A sentence in a prompt isn't a limit.
- **A setting that isn't enforced is an error,** never ignored. Add it to the format when the code enforces it.
- **Anything about one AI provider stays in its runner.**
- **Few dependencies.** Explain any new package in the PR.
- **No runner's program in the published image.** Their licences may not allow it. `compose.yaml` adds it.
- **Only the owner releases.** Never push a tag. The README says what a version number means.

## Don't touch

- `.github/`, unless the ticket is about it: those changes need the owner's review.
