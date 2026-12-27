#!/usr/bin/env bun
// Puts our ready-built extensions into port/extensions, where the packager and a run from a checkout take built-ins from.
// extensions.json pins each one by the SHA-256 of its file list. The code itself never enters this public repository
// (port/extensions/.gitignore): a build takes it from a local folder.
// Usage: bun port/tools/lv24/extensions.ts --from <ready folder> [--allow-pending] [<tree>]
//        bun port/tools/lv24/extensions.ts pack <built extension> <ready folder>    copies it there and pins it
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { nativeBuildFile } from './native-build.ts';

export interface Pinned {
	name: string;
	publisher: string;
	version: string;
	/** The folder's name inside the ready folder. */
	source: string;
	/** SHA-256 over the lines `<sha256>  <path>` of `files`, by path. */
	sha256: string;
	files: Record<string, string>;
}
/** An extension that is still being written: only `--allow-pending` builds without it. */
export type Entry = Pinned | { name: string; publisher: string; pending: string };

const manifestFile = join(import.meta.dir, 'extensions.json');
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const safeName = /^[a-z0-9][a-z0-9-]*$/;
// app-files.ts `skipped` leaves these out of a package, so an extension that needs them breaks only once installed.
const notPackaged = (path: string) => /(^|\/)(src|test|tests|node_modules|\.vscode)(\/|$)|\.(ts|map)$/.test(path) || nativeBuildFile(path);

/** Every file under `folder`, by path from it. A link could lead out of the checked folder. */
function filesOf(folder: string, prefix = ''): string[] {
	return readdirSync(join(folder, prefix)).flatMap(entry => {
		const path = prefix + entry;
		const stat = lstatSync(join(folder, path));
		if (stat.isSymbolicLink()) {
			throw new Error(`${path} is a link`);
		}
		return stat.isDirectory() ? filesOf(folder, `${path}/`) : [path];
	}).sort();
}

const hashesOf = (folder: string) => Object.fromEntries(filesOf(folder).map(path => [path, sha256(readFileSync(join(folder, path)))]));

/** The one hash that pins an extension. */
export const listHash = (files: Record<string, string>) =>
	sha256(Object.keys(files).sort().map(path => `${files[path]}  ${path}\n`).join(''));

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

function identity(folder: string): { name: string; publisher: string; version: string } {
	const { name, publisher, version } = readJson(join(folder, 'package.json'));
	return { name, publisher, version };
}

function checkEntry(entry: Pinned) {
	if (![entry.name, entry.publisher, entry.source].every(name => safeName.test(name))) {
		throw new Error('the name, publisher and source are lower-case words');
	}
	if (listHash(entry.files) !== entry.sha256) {
		throw new Error('sha256 does not belong to the files listed in extensions.json');
	}
}

/** Throws unless `folder` holds exactly the pinned files and names itself as the entry does. */
export function checkFolder(folder: string, entry: Pinned) {
	if (!existsSync(join(folder, 'package.json'))) {
		throw new Error(`no package.json in ${folder}`);
	}
	const found = hashesOf(folder);
	const differences = [
		...Object.keys(found).filter(path => !(path in entry.files)).map(path => `${path} is not in the list`),
		...Object.keys(entry.files).filter(path => !(path in found)).map(path => `${path} is missing`),
		...Object.keys(found).filter(path => path in entry.files && found[path] !== entry.files[path]).map(path => `${path} has another hash`),
	];
	if (differences.length) {
		throw new Error(differences.join(', '));
	}
	const { name, publisher, version } = identity(folder);
	if (name !== entry.name || publisher !== entry.publisher || version !== entry.version) {
		throw new Error(`package.json is ${publisher}.${name} ${version}, expected ${entry.publisher}.${entry.name} ${entry.version}`);
	}
}

/** The built-ins a package gets from elsewhere, by folder and by id, in lower case. */
function otherBuiltins(tree: string, upstream: string): Map<string, string> {
	const taken = new Map<string, string>();
	for (const root of [join(tree, 'port/extensions'), join(tree, 'extensions'), join(upstream, 'extensions')]) {
		for (const folder of existsSync(root) ? readdirSync(root) : []) {
			const path = join(root, folder);
			if (existsSync(join(path, 'package.json'))) {
				const { publisher, name } = identity(path);
				taken.set(folder.toLowerCase(), path).set(`${publisher}.${name}`.toLowerCase(), path);
			}
		}
	}
	for (const [file, key] of [[join(upstream, 'product.json'), 'builtInExtensions'], [join(tree, 'port/product.json'), 'portBuiltInExtensions']]) {
		for (const { name } of readJson(file)[key] ?? []) {
			taken.set(name.toLowerCase(), `${key} of ${file}`);
		}
	}
	return taken;
}

export interface Options {
	tree: string;
	ready: string;
	upstream: string;
	entries: Entry[];
	allowPending?: boolean;
}

/** Installs every pinned extension, or none: all are checked before the first one is copied. */
export function install({ tree, ready, upstream, entries, allowPending = false }: Options) {
	if (!existsSync(join(upstream, 'product.json'))) {
		throw new Error(`no VS Code tree in ${upstream}: set VSCODE_SRC, its built-ins must not share a name with ours`);
	}
	const taken = otherBuiltins(tree, upstream);
	const [installed, pending, unchanged, problems]: string[][] = [[], [], [], []];
	const copies: (() => void)[] = [];
	const names = new Set<string>();
	for (const entry of entries) {
		const target = join(tree, 'port/extensions', entry.name);
		const id = `${entry.publisher}.${entry.name}`;
		try {
			if (names.has(entry.name)) {
				throw new Error('listed twice');
			}
			names.add(entry.name);
			if ('pending' in entry) {
				if (!allowPending) {
					throw new Error(`${entry.pending} (--allow-pending builds without it)`);
				}
				pending.push(entry.name);
				continue;
			}
			checkEntry(entry);
			// An earlier copy of the same extension in its own place is replaced; anything else keeps its name.
			for (const other of [taken.get(entry.name), taken.get(id)]) {
				if (other && (other !== target || taken.get(id) !== target)) {
					throw new Error(`the name is taken by ${other}`);
				}
			}
			const unpackaged = Object.keys(entry.files).filter(notPackaged);
			if (unpackaged.length) {
				throw new Error(`the packager leaves out ${unpackaged.join(', ')}`);
			}
			const source = join(ready, entry.source);
			checkFolder(source, entry);
			if (existsSync(target) && Bun.deepEquals(hashesOf(target), entry.files)) {
				unchanged.push(entry.name);
				continue;
			}
			copies.push(() => {
				rmSync(target, { recursive: true, force: true });
				cpSync(source, target, { recursive: true });
				checkFolder(target, entry);
			});
			installed.push(entry.name);
		} catch (error) {
			problems.push(`${entry.name}: ${(error as Error).message}`);
		}
	}
	if (problems.length) {
		throw new Error(`Nothing was installed:\n${problems.map(problem => `  ${problem}`).join('\n')}`);
	}
	copies.forEach(copy => copy());
	return { installed, pending, unchanged };
}

/** Copies what ships of a built extension into the ready folder and returns its entry. */
export function pack(extension: string, ready: string): Pinned {
	const { name, publisher, version } = identity(extension);
	if (!safeName.test(name)) {
		throw new Error(`unexpected name ${name}`);
	}
	const target = join(ready, name);
	if (existsSync(target) && existsSync(join(target, 'package.json')) && identity(target).name !== name) {
		throw new Error(`${target} is not an earlier ${name}`);
	}
	rmSync(target, { recursive: true, force: true });
	for (const path of filesOf(extension).filter(path => !notPackaged(path))) {
		mkdirSync(join(target, path, '..'), { recursive: true });
		const data = readFileSync(join(extension, path));
		// A Windows checkout turns LF into CRLF: the hash must not depend on where the extension was built.
		writeFileSync(join(target, path), data.includes(0) ? data : data.toString('utf8').replaceAll('\r\n', '\n'));
	}
	const files = hashesOf(target);
	const entry = { name, publisher, version, source: name, sha256: listHash(files), files };
	checkFolder(target, entry);
	return entry;
}

const readEntries = (): Entry[] => readJson(manifestFile).extensions;

async function main(args: string[]) {
	if (args[0] === 'pack') {
		const [, extension, ready] = args;
		if (!extension || !ready) {
			throw new Error('Usage: extensions.ts pack <built extension> <ready folder>');
		}
		const entry = pack(resolve(extension), resolve(ready));
		const entries = readEntries();
		const at = entries.findIndex(({ name }) => name === entry.name);
		entries.splice(at < 0 ? entries.length : at, at < 0 ? 0 : 1, entry);
		writeFileSync(manifestFile, `${JSON.stringify({ extensions: entries }, null, '\t')}\n`);
		console.log(`${entry.name} ${entry.version} ${entry.sha256}`);
		return;
	}
	const from = args.indexOf('--from');
	const ready = from < 0 ? undefined : args.splice(from, 2)[1];
	const allowPending = args.includes('--allow-pending');
	const [tree = join(import.meta.dir, '../../..'), ...rest] = args.filter(arg => arg !== '--allow-pending');
	if (!ready || rest.length || tree.startsWith('-')) {
		throw new Error('Usage: extensions.ts --from <ready folder> [--allow-pending] [<tree>]');
	}
	const root = resolve(tree);
	// As port/tools/lib/vscode-src.ts, for the given tree.
	const upstream = resolve(root, process.env.VSCODE_SRC ?? 'upstream');
	const result = install({ tree: root, ready: resolve(ready), upstream, entries: readEntries(), allowPending });
	result.installed.forEach(name => console.log(`installed ${name}`));
	result.unchanged.forEach(name => console.log(`already there ${name}`));
	result.pending.forEach(name => console.log(`NOT IN THIS BUILD: ${name}`));
}

if (import.meta.main) {
	main(process.argv.slice(2)).catch((error: Error) => {
		console.error(error.message);
		process.exit(1);
	});
}
