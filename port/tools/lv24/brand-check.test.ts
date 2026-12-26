import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { allowed, foreignIds } from './brand-allowed.ts';
import { checkInstallerScript, checkPackage } from './brand-check.ts';
import { nativeBuildFile } from './native-build.ts';
import brand from './brand.json';

const { product, identity } = brand;
let root: string;
const put = (file: string, data: string | Buffer) => {
	mkdirSync(dirname(join(root, file)), { recursive: true });
	writeFileSync(join(root, file), data);
};
const wide = (text: string) => Buffer.from(text, 'utf16le');
const executable = (plain = '', shown = '') => Buffer.concat([
	Buffer.from(`MZ\0\0\\\\.\\pipe\\lv24vsc-user-1\0Software\\Policies\\by.lv24.vsc\0.lv24vsc/argv.json\0${plain}\0`),
	wide('LV24VSCWebviewHost\0ProductName\0LV24 VSC\0'),
	wide(`${shown}\0`),
]);
const installer = (extra = '') => [identity.win32x64AppId, identity.win32arm64AppId, identity.win32x64UserAppId, identity.win32arm64UserAppId].map(id => `#define AppId "${id}"`).join('\n') + `\n${extra}\n`;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'lv24-package-'));
	put('lv24vsc.exe', executable('.rscode/User\0VSCodium or RSCode'));
	put('bin/lv24vsc.cmd', '"%~dp0..\\lv24vsc.exe" %*');
	put('resources/app/product.json', JSON.stringify({ ...product, ...identity }));
	put('resources/app/NOTICE.txt', 'LV24 VSC is a modified version of RSCode (https://github.com/rokartur/rscode).\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('a branded package has nothing to report', () => {
	expect(checkPackage(root, installer())).toEqual([]);
});

test('Windows copies skip the object tree without dropping its sibling binaries', () => {
	const root = 'node_modules\\@scope\\addon\\build\\';
	expect(nativeBuildFile(root + 'Release\\obj')).toBe(true);
	expect(nativeBuildFile(root + 'Debug\\obj\\logs\\state.tlog')).toBe(true);
	expect(nativeBuildFile(root + 'addon.VCXPROJ')).toBe(true);
	expect(nativeBuildFile(root + 'Release\\addon.node')).toBe(false);
	expect(nativeBuildFile(root + 'Release\\driver.dll')).toBe(false);
	expect(nativeBuildFile(root + 'Release\\objects.js')).toBe(false);
});

test('a native build file in a package is reported by name without exposing its contents', () => {
	const file = 'resources/app/extensions/git/node_modules/@scope/addon/build/config.gypi';
	put(file, 'local build information');
	put('resources/app/node_modules/addon/build/Release/host.node', Buffer.from([0]));
	put('resources/app/extensions/tool/server/driver.dll', Buffer.from([0]));
	expect(checkPackage(root)).toEqual([`${file}: native build file`]);
});

const foreignPlaces: [string, () => void, string][] = [
	['the version resource', () => put('lv24vsc.exe', executable('', 'ProductName\0RSCode')), 'lv24vsc.exe (UTF-16): …'],
	['a window behind megabytes of text', () => put('lv24vsc.exe', executable('', `${'a'.repeat(3_000_000)}\0RSCodeWebviewHost`)), 'RSCodeWebviewHost'],
	['the channel of the second instance', () => put('lv24vsc.exe', executable('\\\\.\\pipe\\rscode-user-1')), 'pipe\\rscode-user'],
	['the policies', () => put('lv24vsc.exe', executable('Software\\Policies\\Microsoft\\com.rokartur.rscode')), 'com.rokartur.rscode'],
	['the data folder', () => put('lv24vsc.exe', executable('.rscode/argv.json')), '.rscode/argv.json'],
	['the protocol', () => put('lv24vsc.exe', executable('rscode://settings/')), 'rscode://settings/'],
	['the update feed', () => put('resources/app/out-exthost/bootstrap-exthost.js', 'updateUrl: "https://github.com/rokartur/rscode/releases"'), 'bootstrap-exthost.js: …'],
	['a file name', () => put('bin/rscode.cmd', ''), 'name of bin/rscode.cmd'],
	['a built-in extension', () => put('resources/app/extensions/git/package.json', '{ "description": "Git for RSCode" }'), 'Git for RSCode'],
	['VS Code\'s own identity', () => put('resources/app/extensions/git/main.js', 'win32AppUserModelId: "Microsoft.CodeOSS"'), 'Microsoft.CodeOSS'],
];
for (const [place, change, reported] of foreignPlaces) {
	test(`a foreign name in ${place} is reported`, () => {
		change();
		const problems = checkPackage(root, installer());
		expect(problems.join('\n')).toContain(reported);
	});
}

test('a name of product.json that is missing or not ours is reported', () => {
	put('resources/app/product.json', JSON.stringify({ ...product, ...identity, dataFolderName: '.vscode', win32MutexName: undefined }));
	expect(checkPackage(root)).toEqual([
		'resources/app/product.json: dataFolderName is ".vscode", expected ".lv24vsc"',
		'resources/app/product.json: win32MutexName is undefined, expected "lv24vsc"',
	]);
});

test('a product.json the installer cannot read whole is reported', () => {
	put('resources/app/product.json', JSON.stringify({ ...product, ...identity, filler: 'x'.repeat(65536) }));
	expect(checkPackage(root).join()).toContain('the installer reads fewer than 65536');
});

test('an executable without our names is reported: the scan must see something', () => {
	put('lv24vsc.exe', Buffer.from('MZ\0\0'));
	expect(checkPackage(root).join('\n')).toContain('does not hold "\\\\\\\\.\\\\pipe\\\\lv24vsc-"');
});

test('an allowed name is allowed only as often as its rule says', () => {
	const manifest = (publishers: number) => put('resources/app/extensions/apache/package.json', `{ ${'"publisher": "rscode", '.repeat(publishers)} }`);
	manifest(1);
	expect(checkPackage(root)).toEqual([]);
	manifest(2);
	expect(checkPackage(root).join()).toContain('more than 1: the publisher of an upstream extension');
});

test('the installer writes only our ids and names to the system', () => {
	expect(checkInstallerScript(installer('; RSCode in a comment'))).toEqual([]);
	expect(checkInstallerScript(installer('AppSupportURL=https://github.com/rokartur/rscode/issues')).join()).toContain('AppSupportURL');
	expect(checkInstallerScript(installer(`#define Old "{{${foreignIds[0]}}"`))).toEqual([`code.iss: ${foreignIds[0]} is the AppId of another product`]);
	expect(checkInstallerScript('').length).toBe(4);
});

test('an installer under a foreign name or without our version resource is reported', () => {
	const setup = (file: string, shown: string) => {
		put(`../${file}`, Buffer.concat([Buffer.from('MZ\0\0'), wide(shown)]));
		const path = join(root, '..', file);
		try {
			return checkPackage(root, undefined, path);
		} finally {
			rmSync(path);
		}
	};
	expect(setup('LV24VSCUserSetup-x64-1.151.0.5.exe', 'LV24 VSC Setup')).toEqual([]);
	expect(setup('RSCodeUserSetup-x64-1.151.0.5.exe', 'RSCode Setup')).toHaveLength(3);
});

test('a folder that is not a package is an error, not a clean result', () => {
	rmSync(join(root, 'resources'), { recursive: true });
	expect(() => checkPackage(root)).toThrow('is not a package');
});

test('every allowed name has a reason', () => {
	expect(allowed.filter(({ reason, text }) => reason.length < 10 || !text.global)).toEqual([]);
});
