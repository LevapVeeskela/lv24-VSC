#!/usr/bin/env bun
// Turns the tree of an RSCode release into LV24 VSC: the names of brand.json at the places of places.ts, and our images.
// A second run changes nothing. A missing or changed place stops the run before anything is written.
// Usage: bun port/tools/lv24/brand.ts [--check] [<tree>]     by default the tree this script lies in
// --check only tells whether the places fit, for a new release.
import { Glob } from 'bun';
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { leftoverRules, notShipped, places, shipped, type Place } from './places.ts';

export interface Options {
	list?: Place[];
	/** Look for upstream names that no place and no rule covers. */
	sweep?: boolean;
	write?: boolean;
}

export interface Result {
	/** Files written, folders replaced or removed. */
	changed: string[];
	/** Places of a feature this release does not have yet. */
	skipped: string[];
}

const count = (text: string, part: string) => text.split(part).length - 1;
const excerpt = (text: string) => JSON.stringify(text.length > 90 ? `${text.slice(0, 90)}…` : text);

/** The text with `place` applied; throws when the place is not there. */
export function applied(text: string, place: Extract<Place, { kind: 'text' | 'every' | 'cut' | 'json' }>): string {
	if (place.kind === 'json') {
		const value: Record<string, unknown> = JSON.parse(text);
		const missing = Object.keys(place.replace).filter(key => typeof value[key] !== 'string');
		if (missing.length) {
			throw new Error(`no ${missing.join(', ')}`);
		}
		return JSON.stringify({ ...value, ...place.replace, ...place.add }, null, '\t') + '\n';
	}
	const { to } = place;
	const find = place.kind === 'cut' ? place.from : place.find;
	// Without this, a run could not tell a branded place from a missing one.
	if (!to || !find || find.includes(to)) {
		throw new Error(`the replacement of ${excerpt(find)} does not prove itself`);
	}
	// `to` may hold `find`: only what stands outside of it is unbranded.
	const before = text.split(to).reduce((sum, part) => sum + count(part, find), 0);
	const after = count(text, to);
	if (place.kind === 'every') {
		if (to.includes(find)) {
			throw new Error(`the replacement of ${excerpt(find)} holds it again`);
		}
		if (before === 0 && after === 0) {
			throw new Error(`no ${excerpt(find)}`);
		}
		return text.replaceAll(find, () => to);
	}
	const expected = place.kind === 'cut' ? 1 : place.count;
	if (after === expected && before === 0) {
		return text;
	}
	if (after !== 0 || before !== expected) {
		throw new Error(`expected ${expected} of ${excerpt(find)}, found ${before}${after ? ` beside ${after} branded` : ''}`);
	}
	if (place.kind === 'text') {
		return text.replaceAll(find, () => to);
	}
	const start = text.indexOf(find);
	const end = text.indexOf(place.through, start);
	if (end < 0) {
		throw new Error(`no ${excerpt(place.through)} after ${excerpt(find)}`);
	}
	return text.slice(0, start) + to + text.slice(end + place.through.length);
}

/** The files of a folder, relative and sorted. */
const filesOf = (folder: string) => [...new Glob('**/*').scanSync({ cwd: folder, dot: true })].map(file => file.replaceAll('\\', '/')).sort();

function sameFile(ours: string, theirs: string) {
	return existsSync(theirs) && readFileSync(ours).equals(readFileSync(theirs));
}

function sameTree(ours: string, theirs: string) {
	const files = filesOf(ours);
	return Bun.deepEquals(files, filesOf(theirs)) && files.every(file => sameFile(join(ours, file), join(theirs, file)));
}

export function brandTree(root: string, { list = places, sweep = true, write = true }: Options = {}): Result {
	const texts = new Map<string, { original: string; text: string; crlf: boolean }>();
	const [folders, skipped, problems]: [(() => void)[], string[], string[]] = [[], [], []];
	const changed = new Set<string>();
	for (const place of list) {
		if (place.since && !existsSync(join(root, place.since))) {
			skipped.push(place.file);
			continue;
		}
		const path = join(root, place.file);
		if (place.kind === 'remove') {
			if (existsSync(path)) {
				changed.add(place.file);
				folders.push(() => rmSync(path, { recursive: true }));
			}
			continue;
		}
		if (!existsSync(path)) {
			problems.push(`${place.file}: no such file`);
			continue;
		}
		if (place.kind === 'copy') {
			const source = join(import.meta.dir, place.source);
			if (!existsSync(source)) {
				problems.push(`port/tools/lv24/${place.source}: no such file`);
				continue;
			}
			const isFolder = statSync(source).isDirectory();
			if (!(isFolder ? sameTree(source, path) : sameFile(source, path))) {
				changed.add(place.file);
				folders.push(() => {
					rmSync(path, { recursive: true });
					cpSync(source, path, { recursive: true });
				});
			}
			continue;
		}
		if (!texts.has(place.file)) {
			const original = readFileSync(path, 'utf8');
			// A checkout with core.autocrlf keeps its line ends.
			texts.set(place.file, { original, text: original.replaceAll('\r\n', '\n'), crlf: original.includes('\r\n') });
		}
		const entry = texts.get(place.file)!;
		try {
			entry.text = applied(entry.text, place);
		} catch (error) {
			problems.push(`${place.file}: ${(error as Error).message}`);
		}
	}
	if (sweep && !problems.length) {
		problems.push(...leftovers(root, file => texts.get(file)?.text));
	}
	if (problems.length) {
		throw new Error(`The tree has places brand.ts does not know. Nothing was written. Fix port/tools/lv24/places.ts:\n${problems.map(problem => `  ${problem}`).join('\n')}`);
	}
	if (write) {
		folders.forEach(change => change());
	}
	for (const [file, { original, text, crlf }] of texts) {
		const written = crlf ? text.replaceAll('\n', '\r\n') : text;
		if (written !== original) {
			if (write) {
				writeFileSync(join(root, file), written);
			}
			changed.add(file);
		}
	}
	return { changed: [...changed].sort(), skipped: [...new Set(skipped)].sort() };
}

const isTest = (file: string) => /(^|\/)(tests?|fixtures)(\/|\.rs$)|(_tests|test_support)\.rs$|(\.test\.ts|_test\.py)$/.test(file);
const testModule = /#\[cfg\((?:all\()?test[^\n]*\n(?:#\[[^\n]*\n)*(?:pub(?:\([a-z]+\))? )?mod \w+ \{/;
const comment = /^(\/\/|\/\*|\*|#(?!\[|!)|;)/;

/** `file:line: text` of every upstream name in what ships that no rule of places.ts explains. */
export function leftovers(root: string, branded: (file: string) => string | undefined = () => undefined): string[] {
	const found = [];
	const files = new Set(shipped.flatMap(pattern => [...new Glob(pattern).scanSync({ cwd: root, dot: true })]).map(file => file.replaceAll('\\', '/')));
	for (const file of [...files].sort()) {
		if (isTest(file) || file.includes('node_modules/') || notShipped.some(({ files }) => files.test(file))) {
			continue;
		}
		const text = branded(file) ?? readFileSync(join(root, file), 'utf8');
		if (text.includes('\0') || !/rscode|rokartur|vsrustium/i.test(text)) {
			continue;
		}
		const code = file.endsWith('.rs') ? text.split(testModule)[0] : text;
		for (const [index, line] of code.split('\n').entries()) {
			if (file.endsWith('.patch') && !line.startsWith('+')) {
				continue;
			}
			const trimmed = line.replace(/^\+/, '').trim();
			if (comment.test(trimmed) && !file.endsWith('.md')) {
				continue;
			}
			const rest = leftoverRules.reduce((left, { text }) => left.replaceAll(text, ''), trimmed.replace(/ \/\/ .*$/, ''));
			const at = rest.search(/rscode|rokartur|vsrustium/i);
			if (at >= 0) {
				found.push(`${file}:${index + 1}: ${rest.slice(Math.max(0, at - 50), at + 50)}`);
			}
		}
	}
	return found;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const write = !args.includes('--check');
	const root = resolve(args.find(arg => arg !== '--check') ?? join(import.meta.dir, '../../..'));
	try {
		const { changed, skipped } = brandTree(root, { write });
		changed.forEach(file => console.log(`${write ? 'branded' : 'to brand'} ${file}`));
		skipped.forEach(file => console.log(`not in this release: ${file}`));
		console.log(`${root}: ${changed.length} ${write ? 'changed' : 'to change'}`);
	} catch (error) {
		console.error((error as Error).message);
		process.exit(1);
	}
}
