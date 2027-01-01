import { parse } from './markdown.js';

/** An element with children. Text is always text, never HTML. */
export const el = (tag, props = {}, ...children) => {
	const element = Object.assign(document.createElement(tag), props);
	element.append(...children);
	return element;
};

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

export function messageOf(message, agent) {
	if (message.from === 'person')
		return el(
			'li',
			{ className: 'person' },
			el('span', { className: 'hidden' }, 'You: '),
			message.text
		);
	const item = el('li', {}, el('span', { className: 'hidden' }, `${agent}: `));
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

/** Puts these messages in place of the ones from here on. */
export function showFrom(list, from, made) {
	while (list.children.length > from + 1) list.lastChild.remove();
	const last = list.children[from];
	const [first, ...rest] = made;
	// Only a message from someone else has another class. An answer that ends keeps its own.
	if (last && last.className === first?.className) {
		update(last, first);
		list.append(...rest);
	} else {
		last?.remove();
		list.append(...made);
	}
}
