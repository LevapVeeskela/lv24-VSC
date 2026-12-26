import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import brand from './brand.json';
import { applied, brandTree } from './brand.ts';
import { places, type Place } from './places.ts';

const repository = join(import.meta.dir, '../../..');
let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'lv24-brand-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (file: string, text: string) => {
	mkdirSync(dirname(join(root, file)), { recursive: true });
	writeFileSync(join(root, file), text);
};
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const title: Place = { kind: 'text', file: 'a.rs', find: '"RSCode"', to: '"LV24 VSC"', count: 1 };

describe('a place', () => {
	test('is replaced once and stays', () => {
		const once = applied('title("RSCode")', title as never);
		expect(once).toBe('title("LV24 VSC")');
		expect(applied(once, title as never)).toBe(once);
	});

	test('that is gone, doubled or half done is an error', () => {
		for (const text of ['title(NAME)', '"RSCode" "RSCode"', '"RSCode" "LV24 VSC"', '"LV24 VSC" "LV24 VSC"']) {
			expect(() => applied(text, title as never)).toThrow('expected 1 of');
		}
	});

	test('whose replacement cannot be told from the original is refused', () => {
		expect(() => applied('a RSCode b', { ...title, find: 'RSCode', to: 'Code' } as never)).toThrow('does not prove itself');
		expect(() => applied('a RSCode b', { kind: 'every', file: 'a', find: 'RSCode', to: 'My RSCode' })).toThrow('holds it again');
	});

	test('can be every occurrence', () => {
		const place: Place = { kind: 'every', file: 'a', find: 'rscode', to: 'lv24vsc' };
		expect(applied('rscode rscode', place)).toBe('lv24vsc lv24vsc');
		expect(applied('lv24vsc', place)).toBe('lv24vsc');
		expect(() => applied('vscode', place)).toThrow('no "rscode"');
	});

	test('can be a block, cut through its last line', () => {
		const place: Place = { kind: 'cut', file: 'a', from: 'fn old() {', through: '}\n', to: '// gone\n' };
		expect(applied('a\nfn old() {\n  x\n}\nb\n', place)).toBe('a\n// gone\nb\n');
		expect(applied('a\n// gone\nb\n', place)).toBe('a\n// gone\nb\n');
		expect(() => applied('fn old() {', place)).toThrow('after');
	});

	test('can be a key of a JSON file: a renamed upstream key is an error, a new one is added', () => {
		const place: Place = { kind: 'json', file: 'a', replace: { nameLong: 'LV24 VSC' }, add: { win32DirName: 'LV24 VSC' } };
		expect(JSON.parse(applied('{"nameLong":"RSCode","release":5}', place))).toEqual({ nameLong: 'LV24 VSC', release: 5, win32DirName: 'LV24 VSC' });
		expect(() => applied('{"productName":"RSCode"}', place)).toThrow('no nameLong');
	});
});

describe('a tree', () => {
	test('names the file and the place that is missing, and is left alone', () => {
		put('a.rs', 'title("RSCode")');
		put('b.rs', 'moved');
		const list: Place[] = [title, { ...title, file: 'b.rs' }, { ...title, file: 'c.rs' }, { kind: 'copy', file: 'a.rs', source: 'assets/nothing.png' }];
		expect(() => brandTree(root, { list, sweep: false })).toThrow(/b\.rs: expected 1 of .*RSCode[^]*c\.rs: no such file[^]*nothing\.png: no such file/);
		expect(read('a.rs')).toBe('title("RSCode")');
	});

	test('keeps the line ends of its checkout', () => {
		put('a.rs', 'a\r\ntitle("RSCode")\r\n');
		put('b.rs', 'a\ntitle("RSCode")\n');
		brandTree(root, { list: [{ ...title, find: 'a\ntitle("RSCode")', to: 'a\ntitle("LV24 VSC")' }, { ...title, file: 'b.rs' }], sweep: false });
		expect(read('a.rs')).toBe('a\r\ntitle("LV24 VSC")\r\n');
		expect(read('b.rs')).toBe('a\ntitle("LV24 VSC")\n');
	});

	test('skips a place of a newer feature only while the feature is not there', () => {
		put('a.rs', 'old');
		const list: Place[] = [{ ...title, since: 'feature.rs' }];
		expect(brandTree(root, { list, sweep: false })).toEqual({ changed: [], skipped: ['a.rs'] });
		put('feature.rs', '');
		expect(() => brandTree(root, { list, sweep: false })).toThrow('a.rs: expected 1');
	});

	test('gets our images, whole icon folders included, and loses the workflows', () => {
		put('port/AppIcon.png', 'theirs');
		put('port/AppIcon.icon/icon.json', '{}');
		put('port/AppIcon.icon/Assets/eyes.svg', 'theirs');
		put('.github/workflows/windows.yml', 'on: push');
		const list = places.filter(place => place.kind === 'remove' || (place.kind === 'copy' && /^port\/AppIcon\.(png|icon)$/.test(place.file)));
		expect(brandTree(root, { list, sweep: false }).changed).toEqual(['.github/workflows', 'port/AppIcon.icon', 'port/AppIcon.png']);
		expect(existsSync(join(root, '.github/workflows'))).toBe(false);
		expect(existsSync(join(root, 'port/AppIcon.icon/Assets/eyes.svg'))).toBe(false);
		expect(existsSync(join(root, 'port/AppIcon.icon/Assets/prompt.svg'))).toBe(true);
		expect(brandTree(root, { list, sweep: false }).changed).toEqual([]);
	});

	test('with an upstream name in a new file is an error that names the line', () => {
		put('a.rs', 'title("RSCode")');
		const file = 'native/crates/app/src/new_feature.rs';
		put(file, '// RSCode in a comment is fine (rscode#12)\nshow("Welcome to RSCode");\n#[cfg(test)]\nmod tests {\n    show("RSCode");\n}\n');
		expect(() => brandTree(root, { list: [title] })).toThrow(`${file}:2: show("Welcome to RSCode")`);
		expect(read('a.rs')).toBe('title("RSCode")');
	});
});

/** These read the whole tree, which a busy disk makes slow. */
const wholeTree = 60_000;

describe('this repository', () => {
	test('has every place, and no upstream name outside them', () => {
		expect(() => brandTree(repository, { write: false })).not.toThrow();
	}, wholeTree);

	test('a second run changes nothing', () => {
		for (const { file, since } of places) {
			for (const path of [file, since].filter((path): path is string => !!path && existsSync(join(repository, path)))) {
				cpSync(join(repository, path), join(root, path), { recursive: true });
			}
		}
		brandTree(root, { sweep: false });
		expect(brandTree(root, { sweep: false }).changed).toEqual([]);
		const packager = read('port/tools/package/app-files.ts');
		expect(packager).toContain("import { nativeBuildFile } from '../lv24/native-build.ts'");
		// The module tree, built-ins, fetched extensions and node-pty have separate copy filters.
		expect(packager.match(/!nativeBuildFile\(source\)/g)).toHaveLength(4);
		expect(JSON.parse(read('port/product.json'))).toMatchObject({ ...brand.product, ...brand.identity });
		expect(read('NOTICE.txt')).toContain('not affiliated');
		expect(read('NOTICE.txt')).toContain('Copyright (c) 2026 - present Artur Rok');
	}, wholeTree);
});

test('four installer ids, all different, none of them upstream\'s', () => {
	const { win32x64AppId, win32arm64AppId, win32x64UserAppId, win32arm64UserAppId } = brand.identity;
	const ids = [win32x64AppId, win32arm64AppId, win32x64UserAppId, win32arm64UserAppId];
	expect(new Set(ids).size).toBe(4);
	for (const id of ids) {
		expect(id).toMatch(/^\{\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/);
	}
});
