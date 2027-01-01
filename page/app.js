import { parse } from './markdown.js';

const $ = (id) => document.getElementById(id);
/** An element with children. Text is always text, never HTML. */
const el = (tag, props = {}, ...children) => {
	const element = Object.assign(document.createElement(tag), props);
	element.append(...children);
	return element;
};

/** What's open: a chat, or a new one with an agent. */
let open = {};
let messages = [];
let events;

async function call(method, path, body) {
	const headers = { 'Content-Type': 'application/json' };
	const options = method === 'GET' ? {} : { method, headers, body: JSON.stringify(body ?? {}) };
	const response = await fetch(path, options).catch(() => {
		throw new Error('fleet can’t be reached. Is it still running?');
	});
	const answer = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(answer.message ?? 'Something went wrong');
	return answer;
}

/** Shows a problem instead of losing it. */
const attempt =
	(action) =>
	async (...values) => {
		$('problem').textContent = '';
		try {
			await action(...values);
		} catch (problem) {
			$('problem').textContent = problem.message;
		}
	};

/** Each agent gets a signal flag, chosen by its name: one of eight patterns, in two ways. */
function flagOf(name) {
	const sum = [...name].reduce((sum, c) => sum + c.codePointAt(0), 0);
	return `flag flag${sum % 8}${sum % 16 < 8 ? '' : ' swapped'}`;
}
const flag = (name) => el('span', { className: flagOf(name), ariaHidden: 'true' });

function dayOf(at) {
	const date = new Date(at);
	const now = new Date();
	const yesterday = new Date();
	yesterday.setDate(now.getDate() - 1);
	if (date.toDateString() === now.toDateString()) return 'Today';
	if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
	const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
	return date.toLocaleDateString([], { day: 'numeric', month: 'short', year });
}

async function showHome() {
	const home = await call('GET', '/api/home');
	$('agents').replaceChildren(
		...home.agents.map(({ name, description, problem }) => {
			const about = el('small', {}, problem ?? description ?? '');
			const text = el('span', {}, el('strong', {}, name), about);
			const row = problem
				? el('div', { className: 'row broken' }, flag(name), text)
				: el('a', { className: 'row', href: `#new/${encodeURIComponent(name)}` }, flag(name), text);
			return el('li', {}, row);
		})
	);
	// The newest comes first, so each day is one group.
	const days = Map.groupBy(home.chats, ({ at }) => dayOf(at));
	const groups = [...days].flatMap(([day, chats]) => [
		el('h2', {}, day),
		el('ul', {}, ...chats.map(rowOf))
	]);
	$('chats').replaceChildren(
		...(groups.length ? groups : [el('small', {}, 'Your conversations will be here.')])
	);
}

function rowOf({ id, agent, title, working }) {
	const about = el('small', {}, working ? `${agent}, answering now` : agent);
	const text = el('span', {}, el('span', { className: 'name' }, title), about);
	const row = el('a', { className: 'row', href: `#chat/${id}`, title }, flag(agent), text);
	if (open.id === id) row.ariaCurrent = 'page';
	return el('li', {}, row);
}

const element = (node) => {
	if (typeof node === 'string') return node;
	const [tag, children, address] = node;
	const link = address ? { href: address, target: '_blank', rel: 'noreferrer' } : {};
	const made = el(tag, link, ...children.map(element));
	// Wide tables scroll on their own.
	return tag === 'table' ? el('div', { className: 'wide', tabIndex: 0 }, made) : made;
};

const states = { started: 'Using', done: 'Used', failed: 'Failed:', refused: 'Refused:' };

function partsOf(parts) {
	const made = [];
	let steps = [];
	for (const [i, part] of parts.entries()) {
		if (part.type === 'text') made.push(...parse(part.text).map(element));
		else {
			steps.push(part);
			// Several in a row are one line.
			if (parts[i + 1]?.type === 'action') continue;
			made.push(stepsOf(steps));
			steps = [];
		}
	}
	return made;
}

/** One line that opens. What failed or was refused shows without opening it. */
function stepsOf(steps) {
	const count = (state) => steps.filter((step) => step.state === state).length;
	const about = [steps.length === 1 ? '1 step' : `${steps.length} steps`];
	for (const state of ['failed', 'refused'])
		if (count(state))
			about.push(', ', el('span', { className: state }, `${count(state)} ${state}`));
	const lines = steps.map(({ state, app, name }) =>
		el('p', { className: state }, `${states[state]} ${app}: ${name.replaceAll('_', ' ')}`)
	);
	return el('details', { className: 'steps' }, el('summary', {}, ...about), ...lines);
}

function messageOf(message) {
	if (message.from === 'person')
		return el(
			'li',
			{ className: 'person' },
			el('span', { className: 'hidden' }, 'You: '),
			message.text
		);
	const item = el('li', {}, el('span', { className: 'hidden' }, `${open.agent}: `));
	item.append(...partsOf(message.parts));
	if (message.state === 'working') item.append(el('p', { className: 'working' }, 'Working…'));
	if (message.problem) item.append(el('p', { className: 'ended' }, message.problem));
	return item;
}

/** Changes only what differs, so steps stay open and in focus while an answer is written. */
function update(old, made) {
	const nodes = [...made.childNodes];
	while (old.childNodes.length > nodes.length) old.lastChild.remove();
	for (const [i, node] of nodes.entries()) {
		const now = old.childNodes[i];
		if (!now) old.append(node);
		else if (now.isEqualNode(node)) continue;
		else if (now.nodeName === node.nodeName && ['DETAILS', 'SUMMARY'].includes(node.nodeName))
			update(now, node);
		else now.replaceWith(node);
	}
}

function showMessages({ from, messages: changed }) {
	const list = $('messages');
	const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
	const wasWorking = messages.at(-1)?.state === 'working';
	messages.splice(from, messages.length, ...changed);
	const made = changed.map(messageOf);
	while (list.children.length > from + 1) list.lastChild.remove();
	const last = list.children[from];
	if (last && last.className === made[0]?.className) update(last, made.shift());
	else last?.remove();
	list.append(...made);
	if (atEnd || from === 0) list.scrollTop = list.scrollHeight;
	const working = messages.at(-1)?.state === 'working';
	document.body.classList.toggle('answering', working);
	// Not word by word, which a screen reader couldn't keep up with.
	if (working !== wasWorking) {
		$('status').textContent = working ? `${open.agent} is working` : `${open.agent} has answered`;
		showHome().catch(() => {});
	}
}

function follow(id) {
	events = new EventSource(`/api/chats/${encodeURIComponent(id)}/events`);
	events.onmessage = ({ data }) => {
		const chat = JSON.parse(data);
		open.agent = chat.agent;
		showHeader(chat.agent, chat.title);
		$('problem').textContent = '';
		showMessages(chat);
	};
	events.addEventListener('gone', () => (location.hash = ''));
	events.onerror = () => {
		$('problem').textContent = 'The connection was lost. Trying again…';
	};
}

function showHeader(agent, title) {
	$('agent').textContent = agent;
	$('title').textContent = title;
	$('flag').className = flagOf(agent);
	$('again').href = `#new/${encodeURIComponent(agent)}`;
	$('again').ariaLabel = `New chat with ${agent}`;
	$('text').placeholder = `Message ${agent}`;
	$('text').ariaLabel = `Message ${agent}`;
	document.title = `${title || agent} – fleet`;
}

const show = attempt(async () => {
	events?.close();
	const [kind, value = ''] = location.hash.slice(1).split('/');
	open =
		kind === 'chat' ? { id: value } : kind === 'new' ? { agent: decodeURIComponent(value) } : {};
	const choosing = kind === 'new' && !value;
	messages = [];
	$('messages').replaceChildren();
	$('status').textContent = '';
	document.title = 'fleet';
	document.body.className = choosing ? 'choosing' : open.id || open.agent ? 'open' : '';
	$('delete').hidden = $('again').hidden = !open.id;
	if (open.id) follow(open.id);
	else if (open.agent) {
		showHeader(open.agent, 'New conversation');
		$('text').focus();
	}
	await showHome();
});

const send = attempt(async () => {
	const text = $('text').value;
	if (!text.trim() || document.body.classList.contains('answering')) return;
	if (open.id) await call('POST', `/api/chats/${encodeURIComponent(open.id)}/messages`, { text });
	else location.hash = `chat/${(await call('POST', '/api/chats', { agent: open.agent, text })).id}`;
	$('text').value = '';
	$('messages').scrollTop = $('messages').scrollHeight;
});

$('form').addEventListener('submit', (event) => {
	event.preventDefault();
	send();
});
$('text').addEventListener('keydown', (event) => {
	// On a phone, Enter starts a new line, and the button sends.
	if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
	if (!matchMedia('(pointer: fine)').matches) return;
	event.preventDefault();
	send();
});
$('stop').addEventListener(
	'click',
	attempt(() => call('POST', `/api/chats/${encodeURIComponent(open.id)}/stop`))
);
$('delete').addEventListener(
	'click',
	attempt(async () => {
		if (!confirm('Delete this conversation? This can’t be undone.')) return;
		await call('DELETE', `/api/chats/${encodeURIComponent(open.id)}`);
		location.hash = '';
	})
);
addEventListener('hashchange', show);
show();
