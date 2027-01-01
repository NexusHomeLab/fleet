import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentProblem } from './agent.ts';
import { type Chat, ChatProblem, type Chats } from './chats.ts';

/*
 * Serves chats to a page. Only this computer can reach it, and it refuses requests that another website could cause:
 * that site could otherwise use the agents, and their tools. Other devices come through Tailscale, which says who it is.
 */

/** Where one person's other devices find the page, and that person's Tailscale login. */
export interface Remote {
	origin: string;
	user: string;
}

/** The page's files, and no others. */
const files: Record<string, string> = {
	'/': 'index.html',
	'/app.js': 'app.js',
	'/markdown.js': 'markdown.js',
	'/messages.js': 'messages.js',
	'/style.css': 'style.css',
	'/icon.svg': 'icon.svg',
	'/icon.png': 'icon.png',
	'/app.webmanifest': 'app.webmanifest'
};
const types: Record<string, string> = {
	html: 'text/html; charset=utf-8',
	js: 'text/javascript',
	css: 'text/css',
	svg: 'image/svg+xml',
	png: 'image/png',
	webmanifest: 'application/manifest+json'
};

class Refused extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const headers = {
	'Content-Security-Policy':
		"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	'X-Content-Type-Options': 'nosniff',
	'Referrer-Policy': 'no-referrer',
	// Looking up the name in a link, before anyone clicks it, could already tell another website something.
	'X-DNS-Prefetch-Control': 'off',
	'Cache-Control': 'no-store'
};

export async function serve(
	chats: Chats,
	port: number,
	remote?: Remote,
	host = '127.0.0.1'
): Promise<Server> {
	const server = createServer(async (request, response) => {
		for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
		try {
			check(request, (server.address() as AddressInfo).port, remote);
			await answer(chats, request, response);
		} catch (problem) {
			const known = problem instanceof ChatProblem || problem instanceof AgentProblem;
			if (!known && !(problem instanceof Refused)) console.error(problem);
			const status = problem instanceof Refused ? problem.status : known ? 400 : 500;
			const message = status === 500 ? 'Something went wrong' : (problem as Error).message;
			send(response, { message }, status);
		}
	});
	await new Promise<void>((ready, failed) => {
		server.once('error', (problem: NodeJS.ErrnoException) => {
			const used = problem.code === 'EADDRINUSE';
			failed(used ? new AgentProblem(`Port ${port} is in use. Is fleet already open?`) : problem);
		});
		server.listen(port, host, ready);
	});
	return server;
}

function check({ method, headers }: IncomingMessage, port: number, remote?: Remote) {
	// Tailscale always adds this. The host alone isn't enough: another device could send this computer's.
	const forwarded = headers['x-forwarded-host'] !== undefined;
	const origins = forwarded
		? [remote?.origin]
		: [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
	// Another website can point a name of its own at this computer.
	const origin = origins.find((own) => own && new URL(own).host === headers.host);
	if (!origin) throw new Refused(403, 'This address is not allowed');
	// Tailscale removes this header from what a device sends, and adds its own.
	if (forwarded && `${headers['tailscale-user-login']}`.toLowerCase() !== remote?.user)
		throw new Refused(403, 'This login is not allowed');
	if (method === 'GET') return;
	if (headers.origin !== origin) throw new Refused(403, 'Only the page itself can do this');
	if (headers['content-type'] !== 'application/json') throw new Refused(415, 'Send JSON');
}

async function answer(chats: Chats, request: IncomingMessage, response: ServerResponse) {
	const { pathname } = new URL(request.url ?? '/', 'http://localhost');
	if (request.method === 'GET' && Object.hasOwn(files, pathname)) {
		const file = files[pathname];
		response.setHeader('Content-Type', types[file.split('.')[1]]);
		return response.end(readFileSync(join(import.meta.dirname, '../page', file)));
	}
	const [, id = '', action = ''] = /^\/api\/chats\/([^/]+)(?:\/(\w+))?$/.exec(pathname) ?? [];
	switch (`${request.method} ${id ? `/api/chats/:id/${action}` : pathname}`) {
		case 'GET /api/home':
			return send(response, { agents: chats.agents(), chats: chats.list().map(summary) });
		case 'POST /api/chats': {
			const { agent, text } = await body(request);
			return send(response, { id: chats.start(words(agent, 'agent'), words(text, 'text')).id });
		}
		case 'POST /api/chats/:id/messages':
			chats.send(id, words((await body(request)).text, 'text'));
			return send(response, {});
		case 'POST /api/chats/:id/stop':
			await chats.stop(id);
			return send(response, {});
		case 'DELETE /api/chats/:id/':
			await chats.remove(id);
			return send(response, {});
		case 'GET /api/chats/:id/events':
			return follow(chats, id, response);
		default:
			throw new Refused(404, 'There is no such address');
	}
}

const summary = ({ id, agent, title, at, messages }: Chat) => {
	const last = messages.at(-1);
	return { id, agent, title, at, working: last?.from === 'agent' && last.state === 'working' };
};

/**
 * Sends the whole chat, and then what changed, as server-sent events. When a phone comes back, its browser connects
 * again and gets the whole chat.
 */
function follow(chats: Chats, id: string, response: ServerResponse) {
	let sent = 0;
	let timer: NodeJS.Timeout | undefined;
	const update = () => {
		timer = undefined;
		if (!chats.list().some((chat) => chat.id === id)) return response.end('event: gone\ndata:\n\n');
		const { agent, title, messages } = chats.get(id);
		// The last message that was sent may have changed since.
		const from = Math.max(0, sent - 1);
		sent = messages.length;
		response.write(
			`data: ${JSON.stringify({ agent, title, from, messages: messages.slice(from) })}\n\n`
		);
	};
	chats.get(id);
	response.writeHead(200, { 'Content-Type': 'text/event-stream' });
	update();
	// Not for every word.
	const stop = chats.watch(id, () => {
		timer ??= setTimeout(update, 50);
	});
	const alive = setInterval(() => response.write(':\n\n'), 25_000);
	response.on('close', () => {
		stop();
		clearInterval(alive);
		clearTimeout(timer);
	});
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
	let text = '';
	for await (const part of request.setEncoding('utf8')) {
		text += part;
		if (text.length > 100_000) throw new Refused(413, 'This message is too long');
	}
	try {
		return Object(JSON.parse(text));
	} catch {
		throw new Refused(400, 'Send JSON');
	}
}

function words(value: unknown, at: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new Refused(400, `${at} must be text`);
	return value;
}

function send(response: ServerResponse, value: unknown, status = 200) {
	response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
}
