# fleet

A platform for running AI agents that you describe in a folder. You decide how an agent behaves, which model it uses
and what it can reach. `fleet` comes without agents and adds nothing to your instructions.

It's at an early stage: it checks a folder, and can't run an agent yet.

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
| `runner`             | The program that runs it                                                                                                    |
| `model`              | A model that the runner knows                                                                                               |
| `limits.minutes`     | It's stopped after this long                                                                                                |
| `tools.<name>.url`   | The address of an app's [MCP](https://modelcontextprotocol.io) server. With a key it needs `https`, except on this computer |
| `tools.<name>.key`   | Optional: the name of the environment variable that holds the app's key, never the key                                      |
| `tools.<name>.allow` | The app's tools that the agent may use. All others are refused                                                              |

Anything else in the folder or the file is an error, so a setting never looks active when it isn't. Files that start
with a dot are skipped.

## Use it

You need Node 26. Run `npm ci` once, then:

```bash
node src/cli.ts check <folder>
```
