# fleet

A platform for running AI agents that you describe in a folder. You decide how an agent behaves, which model it uses
and what it can reach. `fleet` comes without agents and adds nothing to your instructions.

It's at an early stage: it checks a folder, runs an agent once when you ask, and lets you chat with your agents
from your own devices.

## Describe an agent

Keep your agents outside this repo, in a private place of your own. Each one is a folder:

| File                     | Holds                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `instructions.md`        | How it behaves, in your own words. It's the agent's whole system prompt                    |
| `agent.yaml`             | What it may use                                                                            |
| `skills/<name>/SKILL.md` | Optional: what it knows how to do, as an [Agent Skill](https://agentskills.io) in one file |

`agent.yaml` has these settings:

| Setting              | Meaning                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `description`        | Optional: what it's for, to show when you choose an agent. The agent doesn't see it                                         |
| `runner`             | The program that runs it. See below                                                                                         |
| `model`              | A model that the runner knows                                                                                               |
| `limits.minutes`     | It's stopped after this long. At most 1440, which is a day                                                                  |
| `tools.<name>.url`   | The address of an app's [MCP](https://modelcontextprotocol.io) server. With a key it needs `https`, except on this computer |
| `tools.<name>.key`   | Optional: the name of the environment variable that holds the app's key, never the key                                      |
| `tools.<name>.allow` | The app's tools that the agent may use. All others are refused                                                              |
| `skills`             | Optional: the names of the skills it has, such as `[plan-a-trip]`. Without it, the agent has none                           |

Anything else in the folder or the file is an error, so a setting never looks active when it isn't. Files that start
with a dot are skipped.

## Use it

You need Node 26. Run `npm ci` once, then:

```bash
node src/cli.ts check <folder>
node src/cli.ts run <folder> "<task>"
node src/cli.ts serve <folder>
```

`run` prints the answer to standard output. What was refused, the tokens used and any problem go to standard error.
An agent sends everything again for each step, so most of the tokens it reads usually come from the cache, which costs less.

`serve` takes the folder that holds your agents' folders, and keeps conversations with them. Other programs on your
computer can reach it too, without a login, but other devices and websites can't. To use it on your phone and laptop, see
[Run fleet on a Mac mini](docs/mac-mini.md), with Docker. You can set:

| Variable     | Meaning                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `FLEET_DATA` | Where conversations are kept, only for you. Usually `~/.local/share/fleet`                     |
| `FLEET_PORT` | Usually 4100                                                                                   |
| `FLEET_HOST` | Only for a container: `0.0.0.0`, so Docker can reach it. Anywhere else it would skip the login |
| `FLEET_URL`  | The address for your other devices, through Tailscale                                          |
| `FLEET_USER` | The only Tailscale login that may use that address. Needed with `FLEET_URL`                    |

A change to an agent applies from the next message. The runner's program keeps a copy of each conversation, and deleting
one deletes both. Claude Code clears its copy after 30 days without use. Then you can still read the conversation, but
not go on with it.

## Runners

| Runner        | Needs                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `claude-code` | [Claude Code](https://code.claude.com), logged in on this computer or with a token from `claude setup-token` in `CLAUDE_CODE_OAUTH_TOKEN` |

A runner is two functions, to run an agent and to forget a conversation: see `src/runner.ts`. Others can be added there for other programs and model providers.

## What protects you, and what doesn't

- An agent has no shell, files or web access. It reaches only the tools and skills you list, whatever its instructions say.
- Commands and hooks inside a skill don't run.
- An agent's keys stay out of arguments and files.
- `fleet` relies on the runner to enforce these limits. In a [container](docs/mac-mini.md), an agent that gets past them
  still can't reach your other files, but it could read the keys and conversations of your other agents.
- **What the agent reads goes to the model's provider,** and `claude-code` also tells the model your account's email address.
- Give each agent its own key with as few rights as possible, so a mistake here can't do more than the key allows.

After changing a runner or updating its program, check the limits with the real one: ask an agent for a tool and a skill
that it doesn't list. Neither should work. For `claude-code`, also ask which skills it was told about, and try to load
those of Claude Code itself, such as `code-review`.

## Releases

Pushing a tag such as `v0.1.0` on `main` publishes the image `ghcr.io/nexushomelab/fleet` for Intel/AMD and ARM, and
writes the release notes, with the image's version and digest. Only the owner does that.

Until 1.0, the numbers mean:

| Version           | Means                                                                             |
| ----------------- | --------------------------------------------------------------------------------- |
| `0.2.1` → `0.2.2` | Only fixes. Nothing to do                                                         |
| `0.2.2` → `0.3.0` | Something new, or something you have to change. Read the notes before you upgrade |

A PR that makes people change something has a `!` in its title, such as `feat!: rename a setting`, and says what to do.
The titles become the release notes. The image doesn't hold a runner's program: `compose.yaml` adds it, with a version of its own.
