// The names of other products that a package may hold, each with the reason. brand-check.ts refuses every other one.
import brand from './brand.json';

export interface Allowed {
	/** The files of the package, by path from its root. */
	files: RegExp;
	/** The text the name stands in: the name must lie inside a match. */
	text: RegExp;
	/** At most this many times per file; without it, any number. */
	max?: number;
	reason: string;
}

/** RSCode, its earlier name and its author, and the names VS Code's open source build gives itself. */
export const foreign = /rscode|rokartur|vsrustium|vscode-gpui|vscode-?oss|code[ -]{1,3}oss|codeoss|com\.visualstudio/gi;

/** The installer AppIds of RSCode: with the same one Windows would take LV24 VSC for an update of it. */
export const foreignIds = ['CD9DBE94-3332-47DC-BB79-B1254C595EE0', '96309A7C-9550-4B14-A754-BD1BA9B82DC8', 'E0BD6F48-F8CA-41CD-B30A-442D302CE819', 'F8F0DCDE-7FF8-4EA7-ACCD-EC89BD74389B'];

const executable = new RegExp(`^(Contents/MacOS/)?${brand.product.applicationName}(\\.exe)?$`);
const hostBundle = /\/out-exthost\/bootstrap-exthost\.js$/;
const app = '(^|/)[Rr]esources/app/';
const upstreamExtension = (path: string) => new RegExp(`${app}extensions/${path}`);

export const allowed: Allowed[] = [
	{ files: /./, text: /rscode#\d+/g, reason: 'an issue of the upstream project, in a comment' },
	{ files: /(^|\/)NOTICE\.txt$/, text: /RSCode \(https:\/\/github\.com\/rokartur\/rscode\)|authors of RSCode|"RSCode" name|^RSCode$|\bRSCode\nCopyright|RSCode is derived from/gm, reason: 'the notice Apache-2.0 requires, and that we are not the authors of RSCode' },
	{ files: upstreamExtension('[^/]+/package\\.json$'), text: /"publisher": "rscode"/g, max: 1, reason: 'the publisher of an upstream extension: its id is what settings and packs refer to' },
	{ files: upstreamExtension('language-pack-\\w+/translations/'), text: /RSCode contributors|the UI strings RSCode shows/g, reason: 'authorship of the translation' },

	{ files: executable, text: /rscode::\w+/g, reason: 'a Rust type name inside the executable' },
	{ files: executable, text: /editorscode\/(will|did)Restore|Verifier errorsCode for/gi, reason: 'two words side by side' },
	{ files: executable, text: /rscode\.pdb\0|rscode\.exe\0\w/g, max: 2, reason: 'Cargo\'s name of the binary, in the link data Windows does not show' },
	{ files: executable, text: /\.rscode\/(User|extensions)|\.vscode-gpui-shared|VSCodium or RSCode/g, reason: 'the settings import asks before it reads RSCode\'s data' },
	{ files: executable, text: /RSCode/g, max: 2, reason: 'the name of that source in the settings import' },
	{ files: executable, text: /\.vscode-oss(-shared)?/g, reason: 'the folder of VSCodium, a source of the settings import' },
	{ files: executable, text: /"Code - OSS Dev(: |",)|nstall 'code-oss'( and optionally 'copilot')? commands? |Code - OSS Dev'code-oss'/g, reason: 'command titles: command_palette.rs puts our name in at run time' },
	{ files: executable, text: /"vscode-gpui\.dump-core-settings"/g, reason: 'the tool that wrote the list of settings' },
	{ files: executable, text: /\) code-oss-dev\/|VSCode  ?\(Code - OSS\)|\(Code - OSS\)/g, reason: 'user agents web pages and extension stores know' },
	{ files: executable, text: /"(\$\()?code-oss\)?"|"Code OSS logo"/g, reason: 'an icon of the codicon font' },

	{ files: hostBundle, text: /nameShort: "Code - OSS Dev",\s+nameLong: "Code - OSS Dev",\s+applicationName: "code-oss",\s+dataFolderName: "\.vscode-oss",\s+urlProtocol: "code-oss"/g, max: 5, reason: 'upstream\'s product of a run without product.json; ours is built in' },
	{ files: hostBundle, text: /codeOss: register2?\("code-oss"/g, reason: 'an icon of the codicon font' },
	{ files: hostBundle, text: /pkgObj = \{ name: "code-oss-dev"/g, max: 1, reason: 'the npm name of VS Code\'s sources' },
	{ files: new RegExp(`${app}package\\.json$`), text: /"name": "code-oss-dev"/g, max: 1, reason: 'the npm name of VS Code\'s sources' },
	{ files: /codicon|(^|\/)mermaid-markdown-features\/webview-out\/|(^|\/)markdown-editor-out\/editor\.css$/, text: /code-?oss|code oss/gi, reason: 'an icon of the codicon font' },
	{ files: upstreamExtension('git/out/protocolHandler\\.js$'), text: /\/\/ example code-oss:/g, reason: 'a comment of an upstream extension' },
	{ files: upstreamExtension('terminal-suggest/out/completions/code\\.js$'), text: /a local web version of Code - OSS/g, reason: 'completion of VS Code\'s own command line' },
	{ files: upstreamExtension('typescript-language-features/out/'), text: /'code-oss'/g, reason: 'upstream\'s check for a development build' },
	{ files: upstreamExtension('[^/]+/server/node_modules/vscode-\\w+-languageservice/README\\.md$'), text: /`code-oss` process/g, reason: 'documentation of a package' },
];
