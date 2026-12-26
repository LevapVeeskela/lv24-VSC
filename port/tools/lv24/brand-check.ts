#!/usr/bin/env bun
// Looks through a built package for another product's name where a person or the system meets it: the executable and its
// version resource, product.json, the command, the built-in extensions, the installer and what it writes to the system.
// Every name that may stay is listed in brand-allowed.ts with the reason; one that is not there is an error.
// Usage: bun port/tools/lv24/brand-check.ts <package folder> [<installer.exe>]
import { Glob } from 'bun';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { allowed, foreign, foreignIds, type Allowed } from './brand-allowed.ts';
import { nativeBuildFile } from './native-build.ts';
import brand from './brand.json';

const { product, identity, fileName } = brand;
const name = product.nameLong;
const id = product.applicationName;
/** code.iss `#sub`: Inno Setup's Pascal script reads the whole file into one string. */
const productSizeLimit = 65536;
const around = 300;

/** What the executable must hold: proof that the scan reads it and that the system meets our names. */
const windowsNames = [`\\\\.\\pipe\\${id}-`, 'Software\\Policies', product.darwinBundleIdentifier, `${product.dataFolderName}/argv.json`, `${fileName}WebviewHost`];

const printable = (text: string) => text.replaceAll(/[^\x20-\x7e]+/g, ' ').trim();

/** `file: …text…` for every foreign name in `text` that no rule for that file covers. */
export function foreignNames(file: string, text: string, uses = new Map<Allowed, number>()): string[] {
	const rules = allowed.filter(rule => rule.files.test(file));
	const found = [];
	for (const match of text.matchAll(foreign)) {
		const start = Math.max(0, match.index - around);
		const near = text.slice(start, match.index + match[0].length + around);
		const at = match.index - start;
		const rule = rules.find(({ text }) => [...near.matchAll(text)].some(hit => hit.index <= at && at + match[0].length <= hit.index + hit[0].length));
		if (rule) {
			uses.set(rule, (uses.get(rule) ?? 0) + 1);
			if (!rule.max || uses.get(rule)! <= rule.max) {
				continue;
			}
		}
		found.push(`${file}: …${printable(near.slice(Math.max(0, at - 50), at + 60))}…${rule ? ` (more than ${rule.max}: ${rule.reason})` : ''}`);
	}
	return found;
}

/** The texts of a binary: its bytes as they are, and its UTF-16 strings, which Windows shows. */
export function binaryTexts(data: Buffer): string[] {
	// A loop, not a regular expression: on a large file one gives up without an error, and every name passes.
	const wide = [];
	for (let start = 0, at = 0; at < data.length; at = start) {
		while (data[at] >= 0x20 && data[at] <= 0x7e && data[at + 1] === 0) {
			at += 2;
		}
		if (at - start >= 10) {
			wide.push(data.toString('utf16le', start, at));
		}
		start = Math.max(at, start + 1);
	}
	return [data.toString('latin1'), wide.join('\n')];
}

function checkBinary(file: string, data: Buffer, required: string[]): string[] {
	const texts = binaryTexts(data);
	const uses = new Map<Allowed, number>();
	// No rule covers the second: a foreign name Windows shows is always an error.
	const problems = texts.flatMap((text, index) => foreignNames(index ? `${file} (UTF-16)` : file, text, uses));
	const missing = required.filter(part => !texts.some(text => text.includes(part)));
	return [...problems, ...missing.map(part => `${file}: does not hold ${JSON.stringify(part)}`)];
}

function checkProduct(file: string, text: string): string[] {
	const value = JSON.parse(text);
	const wrong = Object.entries({ ...product, ...identity }).filter(([key, expected]) => value[key] !== expected);
	return [
		...wrong.map(([key, expected]) => `${file}: ${key} is ${JSON.stringify(value[key])}, expected ${JSON.stringify(expected)}`),
		...(Buffer.byteLength(text) < productSizeLimit ? [] : [`${file}: ${Buffer.byteLength(text)} bytes, the installer reads fewer than ${productSizeLimit}`]),
	];
}

/** The installer packs its script, so its names are read from the script it is compiled from. */
export function checkInstallerScript(script: string): string[] {
	const file = 'code.iss';
	const code = script.split(/\r?\n/).filter(line => !line.trimStart().startsWith(';')).join('\n');
	const ids = [identity.win32x64AppId, identity.win32arm64AppId, identity.win32x64UserAppId, identity.win32arm64UserAppId];
	return [
		...foreignNames(file, code),
		...ids.filter(appId => !code.includes(`"${appId}"`)).map(appId => `${file}: no AppId ${appId}`),
		...foreignIds.filter(appId => script.includes(appId)).map(appId => `${file}: ${appId} is the AppId of another product`),
	];
}

function checkInstaller(path: string): string[] {
	const file = basename(path);
	const expected = new RegExp(`^${fileName}(User|System)Setup-(x64|arm64)-[\\d.]+(-insider)?\\.exe$`);
	const resource = binaryTexts(readFileSync(path))[1];
	return [
		...(expected.test(file) ? [] : [`${file}: expected ${fileName}UserSetup-<arch>-<version>.exe`]),
		...foreignNames(file, resource),
		...(resource.includes(name) ? [] : [`${file}: its version resource does not name ${name}`]),
	];
}

/** Every problem of the package at `root`, sorted by file; `script` is the installer's source. */
export function checkPackage(root: string, script?: string, installer?: string): string[] {
	const files = [...new Glob('**/*').scanSync({ cwd: root, dot: true })].map(file => file.replaceAll('\\', '/')).sort();
	const productFile = files.find(file => /(^|\/)[Rr]esources\/app\/product\.json$/.test(file));
	if (!productFile) {
		throw new Error(`${root} is not a package: no resources/app/product.json`);
	}
	const problems = [];
	const windows = existsSync(join(root, `${id}.exe`));
	const executable = [`${id}.exe`, id, `Contents/MacOS/${id}`].find(file => files.includes(file));
	if (!executable) {
		problems.push(`no executable ${id}`);
	}
	if (windows && !files.includes(`bin/${id}.cmd`)) {
		problems.push(`no command bin/${id}.cmd`);
	}
	for (const file of files) {
		if (nativeBuildFile(file)) {
			problems.push(`${file}: native build file`);
			continue;
		}
		problems.push(...foreignNames(`name of ${file}`, file));
		const data = readFileSync(join(root, file));
		if (file === executable || (/\.(exe|dll|node)$/.test(file) && !file.includes('/'))) {
			problems.push(...checkBinary(file, data, windows && file === executable ? [name, ...windowsNames] : []));
			continue;
		}
		if (data.includes(0)) {
			continue;
		}
		const text = data.toString('utf8');
		if (file === productFile) {
			problems.push(...checkProduct(file, text));
		}
		problems.push(...foreignNames(file, text));
	}
	return [...problems, ...(script === undefined ? [] : checkInstallerScript(script)), ...(installer ? checkInstaller(installer) : [])];
}

if (import.meta.main) {
	const [folder, installer] = process.argv.slice(2);
	if (!folder) {
		console.error('Usage: bun port/tools/lv24/brand-check.ts <package folder> [<installer.exe>]');
		process.exit(2);
	}
	const script = readFileSync(join(import.meta.dir, '../windows/code.iss'), 'utf8');
	const problems = checkPackage(resolve(folder), script, installer && resolve(installer));
	problems.forEach(problem => console.error(problem));
	console.log(problems.length ? `${problems.length} package problems` : `${resolve(folder)}: only ${name}`);
	process.exit(problems.length ? 1 : 0);
}
