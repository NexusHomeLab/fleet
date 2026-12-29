/*
 * Reads the Markdown that models usually write: paragraphs, headings, lists, tables, code and links. The result is a
 * tree of `[tag, children, address]`, which the page turns into elements. Nothing in it can be HTML, and pictures
 * become links, because loading one could send what the agent knows to another website.
 */

const inlines =
	/`([^`]+)`|\*\*(.+?)\*\*(?!\*)|\*([^\s*][^*]*)\*|!?\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;

function inline(text) {
	const nodes = [];
	let at = 0;
	for (const match of text.matchAll(inlines)) {
		const [all, code, strong, em, label, address] = match;
		if (match.index > at) nodes.push(text.slice(at, match.index));
		at = match.index + all.length;
		if (code) nodes.push(['code', [code]]);
		else if (strong) nodes.push(['strong', inline(strong)]);
		else if (em) nodes.push(['em', inline(em)]);
		// The whole address, so a person sees where it goes and what it would send.
		else
			nodes.push(['a', [label && label !== address ? `${label} (${address})` : address], address]);
	}
	if (at < text.length) nodes.push(text.slice(at));
	return nodes;
}

const cells = (line, tag) =>
	line
		.trim()
		.replace(/^\||\|$/g, '')
		.split('|')
		.map((cell) => [tag, inline(cell.trim())]);

const bullet = /^\s*[-*+]\s+/;
const number = /^\s*\d+[.)]\s+/;
const divider = /^\s*\|?[\s:|-]*-[\s:|-]*\|[\s:|-]*$/;
const special = (line, next) =>
	/^\s*(#{1,6}\s|```|---+\s*$)/.test(line) ||
	bullet.test(line) ||
	number.test(line) ||
	(line.includes('|') && divider.test(next ?? ''));

export function parse(text) {
	const lines = text.split('\n');
	const blocks = [];
	let at = 0;
	const take = (fits) => {
		const from = at;
		while (at < lines.length && fits(lines[at], lines[at + 1])) at++;
		return lines.slice(from, at);
	};
	while (at < lines.length) {
		const line = lines[at];
		if (!line.trim()) at++;
		else if (/^\s*```/.test(line)) {
			at++;
			const code = take((other) => !/^\s*```/.test(other)).join('\n');
			at++;
			blocks.push(['pre', [['code', [code]]]]);
		} else if (/^\s*---+\s*$/.test(line)) {
			at++;
			blocks.push(['hr', []]);
		} else if (/^\s*#{1,6}\s/.test(line)) {
			at++;
			blocks.push(['h3', inline(line.replace(/^\s*#+\s+/, ''))]);
		} else if (line.includes('|') && divider.test(lines[at + 1] ?? '')) {
			at += 2;
			const rows = take((other) => other.includes('|')).map((row) => ['tr', cells(row, 'td')]);
			blocks.push(['table', [['tr', cells(line, 'th')], ...rows]]);
		} else if (bullet.test(line) || number.test(line)) {
			const kind = bullet.test(line) ? bullet : number;
			const items = take((other) => kind.test(other)).map((item) => item.replace(kind, ''));
			blocks.push([kind === bullet ? 'ul' : 'ol', items.map((item) => ['li', inline(item)])]);
		} else {
			at++;
			const rest = take((other, next) => other.trim() && !special(other, next));
			blocks.push(['p', inline([line, ...rest].join('\n'))]);
		}
	}
	return blocks;
}
