import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error The page is plain JavaScript.
import { parse } from '../page/markdown.js';

const cases: [string, string, unknown][] = [
	[
		'paragraphs',
		'a\nb\n\nc',
		[
			['p', ['a\nb']],
			['p', ['c']]
		]
	],
	[
		'emphasis',
		'**a *b*** `*c*` 2 * 3 * 4',
		[['p', [['strong', ['a ', ['em', ['b']]]], ' ', ['code', ['*c*']], ' 2 * 3 * 4']]]
	],
	[
		'a heading and a list',
		'## A\n- b\n* c\n1. d',
		[
			['h3', ['A']],
			[
				'ul',
				[
					['li', ['b']],
					['li', ['c']]
				]
			],
			['ol', [['li', ['d']]]]
		]
	],
	[
		'a table',
		'a | b\n--|--\n| 1 | 2 |',
		[
			[
				'table',
				[
					[
						'tr',
						[
							['th', ['a']],
							['th', ['b']]
						]
					],
					[
						'tr',
						[
							['td', ['1']],
							['td', ['2']]
						]
					]
				]
			]
		]
	],
	['code that is not finished', '```js\n# a\n<b>', [['pre', [['code', ['# a\n<b>']]]]]],
	['HTML as text', '<img src=x onerror=alert(1)>', [['p', ['<img src=x onerror=alert(1)>']]]],
	[
		'a picture as a link',
		'![x](https://a.example/?q=1)',
		[['p', [['a', ['x (https://a.example/?q=1)'], 'https://a.example/?q=1']]]]
	],
	['no other kinds of links', '[x](javascript:alert(1))', [['p', ['[x](javascript:alert(1))']]]]
];

for (const [title, text, expected] of cases)
	test(`reads ${title}`, () => assert.deepEqual(parse(text), expected));

test('always finishes, wherever a text is cut off', () => {
	const text = cases.map(([, sample]) => sample).join('\n');
	for (let end = 0; end <= text.length; end++) parse(text.slice(0, end));
});
