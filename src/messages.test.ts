import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Window } from 'happy-dom';
// @ts-expect-error The page is plain JavaScript, without types.
import { messageOf, showFrom } from '../page/messages.js';

const { document } = new Window();
Object.assign(globalThis, { document });

const step = (name: string, state = 'done') => ({ type: 'action', app: 'pantry', name, state });
const text = (text: string) => ({ type: 'text', text });
const answer = (...parts: object[]) =>
	messageOf({ from: 'agent', state: 'working', parts }, 'helper');
const question = (text: string) => messageOf({ from: 'person', text }, 'helper');

const list = document.createElement('ol');
const summaries = () => [...list.querySelectorAll('summary')].map((summary) => summary.textContent);
beforeEach(() => list.replaceChildren());

test('folds steps in a row into one line, and says what went wrong', () => {
	const steps = [step('list_items'), step('read_item'), step('add_item', 'failed')];
	showFrom(list, 0, [
		answer(...steps, step('delete_item', 'refused'), text('Hi'), step('read_item'))
	]);
	assert.deepEqual(summaries(), ['4 steps, 1 failed, 1 refused', '1 step']);
	assert.deepEqual(
		[...list.querySelectorAll('details p')].map((line) => line.textContent),
		[
			'Used pantry: list items',
			'Used pantry: read item',
			'Failed: pantry: add item',
			'Refused: pantry: delete item',
			'Used pantry: read item'
		]
	);
});

test('keeps steps open while an answer is written', () => {
	showFrom(list, 0, [question('Hello'), answer(step('list_items', 'started'))]);
	const details = list.querySelector('details')!;
	const summary = list.querySelector('summary')!;
	details.open = true;
	const steps = [step('list_items'), step('read_item')];
	for (const parts of [steps, [...steps, text('You')], [...steps, text('You have carrots')]])
		showFrom(list, 1, [answer(...parts)]);
	// The same elements, because a new one would lose the focus.
	assert.ok(list.querySelector('details') === details);
	assert.ok(list.querySelector('summary') === summary);
	assert.equal(details.open, true);
	assert.deepEqual(summaries(), ['2 steps']);
	assert.match(list.textContent, /You have carrots/);
	assert.doesNotMatch(list.textContent, /Using/);
});

test('replaces a message with one from someone else, and removes later ones', () => {
	showFrom(list, 0, [question('Hello'), answer(text('Hi')), question('Bye')]);
	showFrom(list, 1, [question('Wait')]);
	assert.deepEqual(
		[...list.children].map((item) => [item.className, item.textContent]),
		[
			['person', 'You: Hello'],
			['person', 'You: Wait']
		]
	);
});
