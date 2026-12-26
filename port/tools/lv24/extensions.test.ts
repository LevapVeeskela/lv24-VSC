import { afterEach, beforeEach, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { install, listHash, pack, type Entry, type Options, type Pinned } from './extensions.ts';
import pinned from './extensions.json';

let root: string;
const put = (file: string, text: string) => {
	mkdirSync(dirname(join(root, file)), { recursive: true });
	writeFileSync(join(root, file), text);
};
const manifest = (name: string, publisher = 'lv24', version = '0.1.0') => JSON.stringify({ name, publisher, version, main: './dist/extension.js' });
const installed = (file: string) => join(root, 'tree/port/extensions', file);
const options = (entries: Entry[], more: Partial<Options> = {}): Options => ({ tree: join(root, 'tree'), ready: join(root, 'ready'), upstream: join(root, 'upstream'), entries, ...more });

/** A stand-in: the real conductor is built elsewhere. */
function stub(name = 'lv24-conductor'): Pinned {
	put(`built/${name}/package.json`, manifest(name));
	put(`built/${name}/dist/extension.js`, 'exports.activate = () => {};\n');
	return pack(join(root, 'built', name), join(root, 'ready'));
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'lv24-extensions-'));
	put('tree/port/product.json', JSON.stringify({ portBuiltInExtensions: [{ name: 'tombi-toml.tombi' }] }));
	put('tree/port/extensions/apache/package.json', manifest('apache', 'rscode'));
	put('upstream/product.json', JSON.stringify({ builtInExtensions: [{ name: 'ms-vscode.js-debug' }] }));
	put('upstream/extensions/git/package.json', manifest('git', 'vscode'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('ready extensions are installed, and a second run changes nothing', () => {
	const entries = [stub(), stub('lv24-ferrum')];
	expect(install(options(entries))).toEqual({ installed: ['lv24-conductor', 'lv24-ferrum'], pending: [], unchanged: [] });
	expect(readFileSync(installed('lv24-conductor/dist/extension.js'), 'utf8')).toBe('exports.activate = () => {};\n');
	expect(install(options(entries))).toEqual({ installed: [], pending: [], unchanged: ['lv24-conductor', 'lv24-ferrum'] });
});

test('packing a built-in keeps its runtime files and leaves out native build output', () => {
	const keep = ['build/index.js', 'build/Release/addon.node', 'build/Release/driver.DLL', 'prebuilds/win32-x64/addon.node', 'media/asset.obj'];
	const drop = [
		'build/config.gypi', 'build/addon.vcxproj', 'build/addon.vcxproj.filters', 'build/binding.sln',
		'build/Release/obj/addon/win.obj', 'build/Release/obj/addon/compile.tlog', 'build/Release/obj/addon/addon.nativecodeanalysis.xml',
		'build/Release/addon.iobj', 'build/Release/addon.lib', 'build/Release/addon.exp', 'build/Release/addon.ipdb',
		'build/Release/addon.pdb', 'server/symbols.PDB',
	];
	for (const file of [...keep, ...drop]) {
		put('built/lv24-conductor/' + file, 'content');
	}
	const entry = stub();
	expect(Object.keys(entry.files).sort()).toEqual([...keep, 'package.json', 'dist/extension.js'].sort());
	expect(install(options([entry])).installed).toEqual(['lv24-conductor']);
});

test('a newer build replaces the earlier one with everything in it', () => {
	put('built/lv24-conductor/media/old.svg', '<svg/>');
	install(options([stub()]));
	rmSync(join(root, 'built/lv24-conductor/media'), { recursive: true });
	expect(install(options([stub()])).installed).toEqual(['lv24-conductor']);
	expect(existsSync(installed('lv24-conductor/media/old.svg'))).toBe(false);
});

const broken: [string, (entry: Pinned) => Pinned | void, string][] = [
	['a changed file', () => put('ready/lv24-conductor/dist/extension.js', 'steal()'), 'dist/extension.js has another hash'],
	['an extra file', () => put('ready/lv24-conductor/dist/extra.js', ''), 'dist/extra.js is not in the list'],
	['a missing file', () => rmSync(join(root, 'ready/lv24-conductor/dist/extension.js')), 'dist/extension.js is missing'],
	['no folder', () => rmSync(join(root, 'ready/lv24-conductor'), { recursive: true }), 'no package.json in'],
	['a list its hash does not belong to', entry => ({ ...entry, sha256: '0'.repeat(64) }), 'sha256 does not belong to the files'],
	['another version than pinned', entry => ({ ...entry, version: '0.2.0' }), 'expected lv24.lv24-conductor 0.2.0'],
	['a source outside the ready folder', entry => ({ ...entry, source: '../built' }), 'lower-case words'],
	['a name outside port/extensions', entry => ({ ...entry, name: '../../evil' }), 'lower-case words'],
];
for (const [what, change, message] of broken) {
	test(`${what} stops the build and installs nothing`, () => {
		const entry = stub();
		const other = stub('lv24-ferrum');
		const entries = [other, change(entry) ?? entry];
		expect(() => install(options(entries))).toThrow(message);
		expect(existsSync(installed('lv24-ferrum'))).toBe(false);
	});
}

test('a file the packager would drop is refused, not lost', () => {
	const entry = stub();
	put('ready/lv24-conductor/src/worker.js', '');
	const files = { ...entry.files, 'src/worker.js': new Bun.CryptoHasher('sha256').update('').digest('hex') };
	expect(() => install(options([{ ...entry, files, sha256: listHash(files) }]))).toThrow('the packager leaves out src/worker.js');
});

test('a link in an extension is refused', () => {
	const entry = stub();
	symlinkSync(join(root, 'upstream'), join(root, 'ready/lv24-conductor/media'), 'junction');
	expect(() => install(options([entry]))).toThrow('media is a link');
});

const taken: [string, () => void][] = [
	['folder in port/extensions', () => put('tree/port/extensions/lv24-conductor/package.json', manifest('another', 'someone'))],
	['folder in the upstream extensions', () => put('upstream/extensions/lv24-conductor/package.json', manifest('conductor', 'vscode'))],
	['id in another folder', () => put('tree/port/extensions/conductor/package.json', manifest('LV24-Conductor', 'LV24'))],
	['id of an extension the build downloads', () => put('upstream/product.json', JSON.stringify({ builtInExtensions: [{ name: 'lv24.lv24-conductor' }] }))],
];
for (const [what, take] of taken) {
	test(`the name taken by a ${what} is an error`, () => {
		const entry = stub();
		take();
		expect(() => install(options([entry]))).toThrow('the name is taken by');
	});
}

test('two entries with one name are an error', () => {
	const entry = stub();
	expect(() => install(options([entry, entry]))).toThrow('listed twice');
});

test('without the upstream tree names cannot be compared, so nothing is installed', () => {
	expect(() => install(options([stub()], { upstream: join(root, 'nowhere') }))).toThrow('set VSCODE_SRC');
});

test('a pending extension stops the build unless it is told to go on', () => {
	const entries: Entry[] = [{ name: 'lv24-conductor', publisher: 'lv24', pending: 'not released yet' }, stub('lv24-ferrum')];
	expect(() => install(options(entries))).toThrow('lv24-conductor: not released yet');
	expect(existsSync(installed('lv24-ferrum'))).toBe(false);
	expect(install(options(entries, { allowPending: true }))).toEqual({ installed: ['lv24-ferrum'], pending: ['lv24-conductor'], unchanged: [] });
});

test('packing keeps what ships, and its hash does not depend on the checkout\'s line ends', () => {
	const unix = stub();
	cpSync(join(root, 'built/lv24-conductor'), join(root, 'windows/lv24-conductor'), { recursive: true });
	put('windows/lv24-conductor/dist/extension.js', 'exports.activate = () => {};\r\n');
	put('windows/lv24-conductor/dist/extension.js.map', '{}');
	put('windows/lv24-conductor/src/extension.ts', '');
	put('windows/lv24-conductor/node_modules/a/index.js', '');
	const windows = pack(join(root, 'windows/lv24-conductor'), join(root, 'ready'));
	expect(Object.keys(windows.files)).toEqual(['dist/extension.js', 'package.json']);
	expect(windows).toEqual(unix);
});

test('extensions.json is consistent, and none of its extensions can be committed here', () => {
	const entries = pinned.extensions as Entry[];
	expect(entries.map(({ name }) => name)).toEqual(['lv24-conductor', 'lv24-ferrum', 'lv24-models', 'lv24-store']);
	const ignored = readFileSync(join(import.meta.dir, '../../extensions/.gitignore'), 'utf8').split(/\r?\n/);
	for (const entry of entries) {
		expect(ignored).toContain(`/${entry.name}/`);
		if (!('pending' in entry)) {
			expect(listHash(entry.files)).toBe(entry.sha256);
			expect(entry.source).toBe(entry.name);
		}
	}
});
