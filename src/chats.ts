import { randomUUID } from 'node:crypto';
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { basename, join } from 'node:path';
import { type Agent, AgentProblem, readAgent } from './agent.ts';
import { type Action, keysFor, type Progress, type Result, runAgent, runnerFor } from './runner.ts';

export type Part =
	| { type: 'text'; text: string }
	| ({ type: 'action'; id: string; state: 'started' | 'done' | 'failed' | 'refused' } & Action);

export type Message = { from: 'person'; text: string } | Answer;

interface Answer {
	from: 'agent';
	state: 'working' | 'done' | 'stopped' | 'failed';
	parts: Part[];
	/** Why it failed or stopped. */
	problem?: string;
	tokens?: Result['tokens'];
}

export interface Chat {
	id: string;
	/** The name of the agent's folder. */
	agent: string;
	runner: string;
	/** The start of the first message. */
	title: string;
	/** When the last message was sent, in milliseconds. */
	at: number;
	messages: Message[];
	/** The runner's own name for the conversation. */
	session?: string;
}

/** An agent as a person can choose it. With a problem, it can't be used yet. */
export interface Choice {
	name: string;
	description?: string;
	problem?: string;
}

/** Something that can't be done now, or with this chat. */
export class ChatProblem extends Error {}

/** Chats with the agents in one folder. Each has a folder of its own in `data`. */
export class Chats {
	readonly #agents: string;
	readonly #data: string;
	readonly #env: NodeJS.ProcessEnv;
	readonly #chats = new Map<string, Chat>();
	readonly #turns = new Map<string, { stop: AbortController; ended: Promise<void> }>();
	readonly #watchers = new Map<string, Set<() => void>>();

	constructor(agents: string, data: string, env = process.env) {
		if (!existsSync(agents)) throw new AgentProblem(`There is no folder ${agents}`);
		this.#agents = agents;
		this.#data = data;
		this.#env = env;
		// Only for this person: conversations are private.
		mkdirSync(data, { recursive: true, mode: 0o700 });
		for (const id of readdirSync(data).filter((name) => /^[0-9a-f-]{36}$/.test(name))) {
			try {
				const file = readFileSync(join(data, id, 'chat.json'), 'utf8');
				const chat: Chat = { ...JSON.parse(file), id };
				const last = chat.messages.at(-1);
				this.#chats.set(id, chat);
				if (last?.from !== 'agent' || last.state !== 'working') continue;
				end(last, 'stopped', 'Stopped, because fleet was closed');
				this.#save(chat);
			} catch (problem) {
				// The others still work.
				console.error(`Can't read or save the conversation in ${join(data, id)}: ${problem}`);
			}
		}
	}

	agents(): Choice[] {
		const folders = readdirSync(this.#agents, { withFileTypes: true });
		return folders
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
			.map(({ name }) => {
				try {
					return { name, description: this.#agent(name).description };
				} catch (problem) {
					if (problem instanceof AgentProblem) return { name, problem: problem.message };
					throw problem;
				}
			});
	}

	/** Newest first. */
	list(): Chat[] {
		return [...this.#chats.values()].sort((a, b) => b.at - a.at);
	}

	get(id: string): Chat {
		const chat = this.#chats.get(id);
		if (!chat) throw new ChatProblem('There is no such conversation');
		return chat;
	}

	start(name: string, text: string): Chat {
		if (!this.agents().some((agent) => agent.name === name))
			throw new ChatProblem('There is no such agent');
		const { runner } = this.#agent(name);
		const [line] = text.trim().split('\n');
		const title = line.length > 60 ? `${line.slice(0, 59)}…` : line;
		const chat: Chat = { id: randomUUID(), agent: name, runner, title, at: 0, messages: [] };
		mkdirSync(this.#work(chat), { recursive: true, mode: 0o700 });
		this.#chats.set(chat.id, chat);
		try {
			this.send(chat.id, text);
		} catch (problem) {
			this.#chats.delete(chat.id);
			rmSync(join(this.#data, chat.id), { recursive: true, force: true });
			throw problem;
		}
		return chat;
	}

	/** Starts a turn. It goes on by itself: `watch` tells when there is more. */
	send(id: string, text: string) {
		const chat = this.get(id);
		if (this.#turns.has(id)) throw new ChatProblem('The agent is still answering');
		const agent = this.#agent(chat.agent);
		if (agent.runner !== chat.runner)
			throw new ChatProblem(
				`${chat.agent} now runs with ${agent.runner}, which doesn't know this conversation. Start a new one`
			);
		const answer: Answer = { from: 'agent', state: 'working', parts: [] };
		const next = { at: Date.now(), messages: [...chat.messages, { from: 'person', text }, answer] };
		// First, so nothing changes when it fails.
		this.#save({ ...chat, ...next } as Chat);
		Object.assign(chat, next);
		const stop = new AbortController();
		const ended = this.#turn(chat, agent, text, answer, stop.signal).finally(() => {
			this.#turns.delete(id);
			try {
				this.#save(chat);
			} catch (problem) {
				// The answer is still there until fleet is closed.
				console.error(problem);
			}
			this.#changed(id);
		});
		this.#turns.set(id, { stop, ended });
		this.#changed(id);
	}

	async stop(id: string) {
		const turn = this.#turns.get(id);
		turn?.stop.abort();
		await turn?.ended;
	}

	async stopAll() {
		await Promise.all([...this.#turns.keys()].map((id) => this.stop(id)));
	}

	/** Deletes the runner's copy first, so a failure doesn't leave one that nobody sees. */
	async remove(id: string) {
		const chat = this.get(id);
		await this.stop(id);
		await runnerFor(chat)
			.forget(this.#work(chat))
			.catch((problem: Error) => {
				throw new ChatProblem(problem.message);
			});
		this.#chats.delete(id);
		rmSync(join(this.#data, id), { recursive: true, force: true });
		this.#changed(id);
	}

	/** Calls `changed` after each change, until the function it returns is called. */
	watch(id: string, changed: () => void): () => void {
		const watchers = this.#watchers.get(id) ?? new Set();
		this.#watchers.set(id, watchers.add(changed));
		return () => {
			watchers.delete(changed);
			if (!watchers.size) this.#watchers.delete(id);
		};
	}

	#changed(id: string) {
		for (const changed of this.#watchers.get(id) ?? []) changed();
	}

	/** Read again each time, so a change applies from the next turn. */
	#agent(name: string): Agent {
		const agent = readAgent(join(this.#agents, basename(name)));
		runnerFor(agent);
		keysFor(agent, this.#env);
		return agent;
	}

	async #turn(chat: Chat, agent: Agent, text: string, answer: Answer, stop: AbortSignal) {
		const onProgress = (progress: Progress) => {
			add(answer.parts, progress);
			this.#changed(chat.id);
		};
		const conversation = { folder: this.#work(chat), session: chat.session, onProgress };
		try {
			const result = await runAgent(agent, text, { stop, conversation }, this.#env);
			chat.session = result.session ?? chat.session;
			answer.tokens = result.tokens;
			if (!result.ok) return end(answer, stop.aborted ? 'stopped' : 'failed', result.text);
			if (!answer.parts.some((part) => part.type === 'text'))
				answer.parts.push({ type: 'text', text: result.text });
			end(answer, 'done');
		} catch (problem) {
			end(answer, 'failed', String(problem));
		}
	}

	#work = ({ id }: Chat) => join(this.#data, id, 'work');

	#save(chat: Chat) {
		const file = join(this.#data, chat.id, 'chat.json');
		// Never half a file, also if the computer stops.
		writeFileSync(`${file}.new`, JSON.stringify(chat), { mode: 0o600 });
		renameSync(`${file}.new`, file);
	}
}

function add(parts: Part[], progress: Progress) {
	const last = parts.at(-1);
	if (progress.type === 'action') parts.push({ ...progress, state: 'started' });
	else if (progress.type === 'end') {
		const action = parts.find((part) => part.type === 'action' && part.id === progress.id);
		if (action?.type === 'action') action.state = progress.state;
	} else if (last?.type === 'text') last.text += progress.text;
	else parts.push(progress);
}

function end(answer: Answer, state: Answer['state'], problem?: string) {
	answer.state = state;
	answer.problem = problem;
	// Whether these still happened isn't known.
	for (const part of answer.parts)
		if (part.type === 'action' && part.state === 'started') part.state = 'failed';
}
