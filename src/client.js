// dsh-workbench client bundle
// A Files explorer for the dsh web GUI: a drawer (triggered from the
// composer tool row) with a workspace file tree and an editable Monaco
// editor. Chat file links open in the drawer instead of the OS.
//
// Bundle contract (mirrors @deepseek-ai/dsh-client-ui-tool):
//   window.__ModuleLoader__.load({ id, factory: (require) => { ... } })
// The factory must export { inject, apply } — a cordis plugin. Dependencies
// resolve through the module table: react (static seed) is available without
// declaring anything.
"use strict";

const React = require("react");
const { useState, useEffect, useRef, useMemo, useCallback } = React;
const Primitives = require("@deepseek-ai/dsh-client-ui-primitives");
const lsp = require("./lsp.js");

// ── language mapping ──

const LANG_ALIASES = {
	// C family
	csharp: "csharp", "c#": "csharp", cs: "csharp", csx: "csharp",
	cpp: "cpp", "c++": "cpp", cc: "cpp", cxx: "cpp", h: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cppm: "cpp", inl: "cpp",
	c: "c",
	objectivec: "objective-c", "objective-c": "objective-c", m: "objective-c", mm: "objective-c",
	// Web
	typescript: "typescript", ts: "typescript", tsx: "typescriptreact", mts: "typescript", cts: "typescript",
	javascript: "javascript", js: "javascript", jsx: "javascriptreact", mjs: "javascript", cjs: "javascript", es6: "javascript",
	html: "html", htm: "html", cshtml: "html", razor: "html", vue: "html", svelte: "html", xhtml: "html",
	css: "css", scss: "scss", less: "less", sass: "scss",
	json: "json", jsonc: "json", json5: "json", geojson: "json",
	xml: "xml", csproj: "xml", props: "xml", targets: "xml", resx: "xml", config: "xml", nuspec: "xml", xaml: "xml", svg: "xml", plist: "xml", xsd: "xml", wsdl: "xml",
	markdown: "markdown", md: "markdown", mdx: "markdown", markdownx: "markdown",
	yaml: "yaml", yml: "yaml",
	// Scripting
	python: "python", py: "python", pyw: "python", pyi: "python",
	ruby: "ruby", rb: "ruby", gemspec: "ruby", rake: "ruby",
	php: "php", php3: "php", php4: "php", php5: "php", phtml: "php",
	perl: "perl", pl: "perl", pm: "perl",
	lua: "lua",
	powershell: "powershell", ps1: "powershell", pwsh: "powershell", psd1: "powershell", psm1: "powershell", ps1xml: "powershell",
	shell: "shell", sh: "shell", bash: "shell", zsh: "shell", ksh: "shell", fish: "shell",
	bat: "bat", cmd: "bat", batch: "bat",
	// JVM & .NET & systems
	java: "java", jsp: "java",
	kotlin: "kotlin", kt: "kotlin", kts: "kotlin",
	scala: "scala", sc: "scala",
	groovy: "groovy", gvy: "groovy", gradle: "groovy",
	fsharp: "fsharp", fs: "fsharp", fsi: "fsharp", fsx: "fsharp", fsscript: "fsharp",
	vb: "vb", vbnet: "vb",
	go: "go", golang: "go",
	rust: "rust", rs: "rust",
	swift: "swift",
	dart: "dart",
	// Data & config
	sql: "sql", mysql: "sql", pgsql: "sql", psql: "sql",
	ini: "ini", conf: "ini", properties: "ini", env: "ini", editorconfig: "ini",
	toml: "ini",
	txt: "plaintext", text: "plaintext", plaintext: "plaintext", log: "plaintext", gitignore: "plaintext", dockerignore: "plaintext", sln: "plaintext", gitattributes: "plaintext", license: "plaintext", lock: "plaintext",
	csv: "plaintext", tsv: "plaintext", diff: "plaintext", patch: "plaintext",
	// Infra
	dockerfile: "dockerfile", docker: "dockerfile", containerfile: "dockerfile",
	makefile: "plaintext", make: "plaintext", cmake: "plaintext", mk: "plaintext",
	protobuf: "protobuf", proto: "protobuf",
	graphql: "graphql", gql: "graphql",
	tf: "hcl", terraform: "hcl", hcl: "hcl",
	// Docs
	rst: "restructuredtext", rest: "restructuredtext",
	tex: "latex", latex: "latex", bib: "latex", sty: "latex",
	// Other langs Monaco ships
	clojure: "clojure", clj: "clojure", cljs: "clojure", edn: "clojure",
	coffeescript: "coffeescript", coffee: "coffeescript",
	elixir: "elixir", ex: "elixir", exs: "elixir",
	erlang: "plaintext", erl: "plaintext",
	haskell: "plaintext", hs: "plaintext",
	r: "r", rscript: "r",
	pascal: "pascal", pas: "pascal", pp: "pascal",
	abap: "abap",
	apex: "apex",
	azcli: "azcli",
	bicep: "bicep",
	cameligo: "cameligo",
	csp: "csp",
	cypher: "cypher", cyp: "cypher",
	ecl: "ecl",
	flow9: "flow9",
	freemarker2: "freemarker2", ftl: "freemarker2",
	handlebars: "handlebars", hbs: "handlebars",
	jolie: "jolie", ol: "jolie",
	julia: "julia", jl: "julia",
	lexon: "lexon",
	liquid: "liquid",
	m3: "m3",
	mips: "mips", s: "mips",
	msdax: "msdax",
	pascaligo: "pascaligo",
	powerquery: "powerquery", pq: "powerquery",
	pug: "pug", jade: "pug",
	qsharp: "qsharp", qs: "qsharp",
	redis: "redis",
	redshift: "redshift",
	sb: "sb",
	solidity: "solidity", sol: "solidity",
	sophia: "sophia",
	sparql: "sparql", rq: "sparql",
	st: "st",
	systemverilog: "systemverilog", sv: "systemverilog", svh: "systemverilog",
	tcl: "tcl", tk: "tcl",
	twig: "twig",
	typespec: "typespec", tsp: "typespec",
	wgsl: "wgsl",
	zenscript: "zenscript", zs: "zenscript"
};

/**
 * Map a file path (or a language hint) to a Monaco language id. Accepts both
 * full paths ("C:\\proj\\Foo.cs") and bare hints ("csharp"/"cs").
 */
function mapLang(lang) {
	if (!lang) return undefined;
	const str = String(lang).toLowerCase().replace(/^\./, "");
	const direct = LANG_ALIASES[str];
	if (direct !== void 0) return direct;
	// path: strip directory and take the extension
	const base = str.split(/[\\/]/).pop() ?? str;
	const dot = base.lastIndexOf(".");
	if (dot <= 0 || dot === base.length - 1) return undefined;
	const ext = base.slice(dot + 1);
	return LANG_ALIASES[ext] ?? undefined;
}

// ── terminal fonts: pick from fonts installed on this machine ──

const TERM_FONTS = [
	{ id: "maple", label: "Maple Mono NF CN (连字+中文)", family: '"Maple Mono NF CN", "Maple Mono", Consolas, monospace' },
	{ id: "cascadia", label: "Cascadia Code (连字)", family: '"Cascadia Code", "Cascadia Mono", Consolas, monospace' },
	{ id: "cascadiamono", label: "Cascadia Mono", family: '"Cascadia Mono", Consolas, monospace' },
	{ id: "consolas", label: "Consolas", family: 'Consolas, "Courier New", monospace' },
	{ id: "dejavu", label: "DejaVu Sans Mono", family: '"DejaVu Sans Mono", Consolas, monospace' },
	{ id: "jetbrains", label: "JetBrains Mono (连字)", family: '"JetBrains Mono", Consolas, monospace' },
	{ id: "firacode", label: "Fira Code (连字)", family: '"Fira Code", "FiraCode Nerd Font", Consolas, monospace' },
	{ id: "hack", label: "Hack / Hack Nerd Font", family: '"Hack Nerd Font", "Hack", Consolas, monospace' },
	{ id: "sarasa", label: "Sarasa Mono SC (更纱黑体)", family: '"Sarasa Mono SC", "Sarasa Term SC", "Microsoft YaHei Mono", "Microsoft YaHei", monospace' },
	{ id: "yahei", label: "Microsoft YaHei (微软雅黑)", family: '"Microsoft YaHei", "Microsoft YaHei UI", sans-serif' },
	{ id: "simhei", label: "SimHei (黑体)", family: '"SimHei", "Microsoft YaHei", sans-serif' },
	{ id: "simsun", label: "NSimSun (新宋体)", family: '"NSimSun", "SimSun", monospace' },
	{ id: "courier", label: "Courier New", family: '"Courier New", monospace' },
	{ id: "menlo", label: "Menlo", family: 'Menlo, Consolas, monospace' },
	{ id: "monaco", label: "Monaco", family: 'Monaco, Consolas, monospace' }
];

/** Fonts present on this machine (document.fonts.check works for installed fonts). */
function installedTermFonts() {
	try {
		return TERM_FONTS.filter((f) => document.fonts?.check?.(`16px ${f.family}`) !== false);
	} catch {
		return TERM_FONTS;
	}
}

// ── xterm loader (CDN, same pattern as Monaco) ──
// xterm 6.0 (latest stable) + WebGL renderer when available; the WebGL
// addon improves glyph rendering for ligature fonts (Maple Mono, Cascadia
// Code). xterm 8.x (full ligature support) is a next-channel release and not
// published to npm latest, so we stay on 6.0.

const XTERM_VERSION = "6.0.0";
const XTERM_FIT_VERSION = "0.10.0";
const XTERM_WEBGL_VERSION = "0.18.0";
const XTERM_CDNS = [
	`https://cdn.jsdelivr.net/npm/@xterm/xterm@${XTERM_VERSION}/lib/xterm.js`,
	`https://unpkg.com/@xterm/xterm@${XTERM_VERSION}/lib/xterm.js`,
	`https://registry.npmmirror.com/@xterm/xterm/${XTERM_VERSION}/files/lib/xterm.js`
];
const XTERM_FIT_CDNS = [
	`https://cdn.jsdelivr.net/npm/@xterm/addon-fit@${XTERM_FIT_VERSION}/lib/addon-fit.js`,
	`https://unpkg.com/@xterm/addon-fit@${XTERM_FIT_VERSION}/lib/addon-fit.js`,
	`https://registry.npmmirror.com/@xterm/addon-fit/${XTERM_FIT_VERSION}/files/lib/addon-fit.js`
];
const XTERM_WEBGL_CDNS = [
	`https://cdn.jsdelivr.net/npm/@xterm/addon-webgl@${XTERM_WEBGL_VERSION}/lib/addon-webgl.js`,
	`https://unpkg.com/@xterm/addon-webgl@${XTERM_WEBGL_VERSION}/lib/addon-webgl.js`,
	`https://registry.npmmirror.com/@xterm/addon-webgl/${XTERM_WEBGL_VERSION}/files/lib/addon-webgl.js`
];

let xtermPromise = null;

/**
 * Load a UMD script while the Monaco AMD loader owns `window.define`.
 * UMD bundles detect define and switch to the AMD path, which Monaco's
 * loader rejects ("only one anonymous define call per script file"). Hide
 * define for the duration so the bundle exports to window instead.
 */
async function loadUmdrScript(urls, globalName) {
	const savedDefine = window.define;
	try {
		// Replace (not delete) define: a non-configurable property would make
		// delete throw in strict mode; assignment to undefined is always safe
		// and UMD's `typeof define === "function"` check then falls through.
		// Force via defineProperty first: some AMD loaders expose a
		// non-writable define and a bare assignment silently fails, leaving
		// UMD bundles on the AMD branch (window global never appears).
		try {
			Object.defineProperty(window, "define", { value: void 0, writable: true, configurable: true });
		} catch {
			window.define = void 0;
		}
		let lastError = null;
		for (const url of urls) {
			try {
				console.log(`[dsh-workbench] loading ${globalName} from ${url}`);
				await loadScript(url);
				lastError = null;
				break;
			} catch (error) {
				lastError = error;
			}
		}
		if (lastError) throw lastError;
		for (let tries = 0; tries < 50; tries++) {
			if (window[globalName]) {
				console.log(`[dsh-workbench] ${globalName} ready`);
				return;
			}
			await new Promise((r) => setTimeout(r, 100));
		}
		throw new Error(`${globalName} did not appear after loading`);
	} finally {
		try {
			Object.defineProperty(window, "define", { value: savedDefine, writable: true, configurable: true });
		} catch {
			window.define = savedDefine;
		}
	}
}

function loadXterm() {
	if (window.Terminal && window.FitAddon) return Promise.resolve(window.Terminal);
	if (xtermPromise) return xtermPromise;
	xtermPromise = (async () => {
		// css first (idempotent)
		if (!document.querySelector('link[data-dsh-xterm-css]')) {
			const link = document.createElement("link");
			link.rel = "stylesheet";
			link.dataset.dshXtermCss = "1";
			link.href = `https://cdn.jsdelivr.net/npm/@xterm/xterm@${XTERM_VERSION}/css/xterm.css`;
			document.head.append(link);
		}
		await loadUmdrScript(XTERM_CDNS, "Terminal");
		// Addons are enhancements, not requirements: a failed FitAddon/WebGL
		// load must not take the whole terminal down.
		try {
			await loadUmdrScript(XTERM_FIT_CDNS, "FitAddon");
		} catch (error) {
			console.warn("[dsh-workbench] FitAddon unavailable (no auto-fit):", error.message);
		}
		try {
			await loadUmdrScript(XTERM_WEBGL_CDNS, "WebglAddon");
		} catch (error) {
			console.warn("[dsh-workbench] WebglAddon unavailable:", error.message);
		}
		if (!window.Terminal) throw new Error("xterm failed to load");
		console.log("[dsh-workbench] xterm", XTERM_VERSION, "ready; WebglAddon:", typeof window.WebglAddon);
		return window.Terminal;
	})().catch((error) => {
		xtermPromise = null;
		throw error;
	});
	return xtermPromise;
}

// ── monaco themes ──

const MONACO_THEMES = [
	{ id: "vs-dark", label: "Dark (VS)" },
	{ id: "vs", label: "Light (VS)" },
	{ id: "hc-black", label: "High Contrast" },
	{ id: "one-dark", label: "One Dark" },
	{ id: "github-light", label: "GitHub Light" }
];

/**
 * Register the custom themes once Monaco is loaded. Built-ins (vs, vs-dark,
 * hc-black, hc-light) need no registration.
 */
function registerMonacoThemes(monaco) {
	monaco.editor.defineTheme("one-dark", {
		base: "vs-dark",
		inherit: true,
		rules: [
			{ token: "comment", foreground: "7d8799", fontStyle: "italic" },
			{ token: "keyword", foreground: "c678dd" },
			{ token: "string", foreground: "98c379" },
			{ token: "number", foreground: "d19a66" },
			{ token: "type", foreground: "e5c07b" },
			{ token: "function", foreground: "61afef" },
			{ token: "variable", foreground: "e06c75" },
			{ token: "operator", foreground: "56b6c2" }
		],
		colors: {
			"editor.background": "#282c34",
			"editor.foreground": "#abb2bf",
			"editor.lineHighlightBackground": "#2c313a",
			"editor.selectionBackground": "#3e4451",
			"editorCursor.foreground": "#528bff",
			"editorIndentGuide.background1": "#3b4048",
			"editorLineNumber.foreground": "#495162",
			"editorLineNumber.activeForeground": "#abb2bf"
		}
	});
	monaco.editor.defineTheme("github-light", {
		base: "vs",
		inherit: true,
		rules: [
			{ token: "comment", foreground: "6e7781", fontStyle: "italic" },
			{ token: "keyword", foreground: "cf222e" },
			{ token: "string", foreground: "0a3069" },
			{ token: "number", foreground: "0550ae" },
			{ token: "type", foreground: "953800" },
			{ token: "function", foreground: "8250df" },
			{ token: "variable", foreground: "24292f" },
			{ token: "operator", foreground: "0550ae" }
		],
		colors: {
			"editor.background": "#ffffff",
			"editor.foreground": "#24292f",
			"editor.lineHighlightBackground": "#f6f8fa",
			"editor.selectionBackground": "#c8e1ff",
			"editorCursor.foreground": "#0969da",
			"editorIndentGuide.background1": "#d0d7de",
			"editorLineNumber.foreground": "#6e7781",
			"editorLineNumber.activeForeground": "#24292f"
		}
	});
}

// ── monaco loader (AMD build over multiple CDNs, overridable) ──

const MONACO_VERSION = "0.52.2";
const MONACO_CDNS = [
	`https://cdn.jsdelivr.net/npm/monaco-editor@${MONACO_VERSION}/min/vs`,
	`https://unpkg.com/monaco-editor@${MONACO_VERSION}/min/vs`,
	`https://registry.npmmirror.com/monaco-editor/${MONACO_VERSION}/files/min/vs`
];

let monacoPromise = null;

function loadLink(href) {
	return new Promise((resolve, reject) => {
		const el = document.createElement("link");
		el.rel = "stylesheet";
		el.href = href;
		el.addEventListener("load", () => resolve(), { once: true });
		el.addEventListener("error", () => reject(new Error(`monaco: css failed: ${href}`)), { once: true });
		document.head.append(el);
	});
}

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const el = document.createElement("script");
		el.async = true;
		el.src = src;
		el.addEventListener("load", () => { el.remove(); resolve(); }, { once: true });
		el.addEventListener("error", () => { el.remove(); reject(new Error(`monaco: script failed: ${src}`)); }, { once: true });
		document.head.append(el);
	});
}

async function loadMonacoFrom(base) {
	await loadLink(`${base}/editor/editor.main.css`);
	await loadScript(`${base}/loader.js`);
	await new Promise((resolve, reject) => {
		window.require.config({ paths: { vs: base } });
		window.require(["vs/editor/editor.main"], resolve, reject);
	});
	if (!window.monaco) throw new Error("monaco: editor.main loaded without global");
	return window.monaco;
}

function loadMonaco() {
	if (window.monaco && window.monaco.editor) return Promise.resolve(window.monaco);
	if (monacoPromise) return monacoPromise;
	const bases = [window.__DSH_MONACO_BASE__, ...MONACO_CDNS].filter(Boolean);
	monacoPromise = (async () => {
		let lastError;
		for (const base of bases) {
			try {
				return await loadMonacoFrom(base);
			} catch (error) {
				lastError = error;
			}
		}
		throw lastError ?? new Error("monaco: all CDNs failed");
	})().catch((error) => {
		monacoPromise = null;
		throw error;
	});
	return monacoPromise;
}

// ── shared chrome ──

const h = React.createElement;

let monacoBootstrapped = false;

/** Register themes + LSP providers exactly once, however many components load Monaco. */
function bootstrapMonaco(monaco) {
	if (monacoBootstrapped) return;
	monacoBootstrapped = true;
	registerMonacoThemes(monaco);
	lsp.installCSharpLsp(monaco);
	lsp.installTsLsp(monaco);
}

function useMonaco() {
	const [monaco, setMonaco] = useState(null);
	const [error, setError] = useState(null);
	useEffect(() => {
		let alive = true;
		loadMonaco().then((m) => {
			bootstrapMonaco(m);
			if (alive) setMonaco(m);
		})
			.catch((e) => { if (alive) setError(e); });
		return () => { alive = false; };
	}, []);
	return [monaco, error];
}

// ── plugin registration ──
// Tool-card Monaco previews are intentionally NOT registered: one editor per
// message card stalls the chat. Monaco lives only in the Files drawer.

const inject = ["slots"];
function apply(ctx) {
	console.log("[dsh-workbench] apply: registering files explorer");
	ctx.effect(installFileLinkInterceptor, "dsh-workbench: chat file link interceptor");
	// Injected styles ride the plugin's fiber; the slot registry claims them
	// for HMR bookkeeping automatically.
	const style = document.createElement("style");
	style.dataset.plugin = "dsh-workbench";
	style.textContent = `
.dsh-files {
  display: flex; height: 100%; min-height: 0;
  font-size: 13px;
  color: var(--dsw-alias-label-primary, #e4e4e7);
}
.dsh-files-sidebar {
  width: 260px; flex: none;
  border-right: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  display: flex; flex-direction: column; min-height: 0;
}
.dsh-files-sidebar-title {
  padding: 8px 12px; font-size: 11px; font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.5px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-files-tree { flex: 1; overflow: auto; padding: 4px 0; }
.dsh-files-row {
  display: flex; align-items: center; gap: 5px;
  padding: 3px 8px; cursor: pointer;
  white-space: nowrap; overflow: hidden;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-files-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-files-row-active { background: var(--dsw-alias-interactive-bg-active, rgba(255,255,255,0.1)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-row-dir { font-weight: 500; }
.dsh-files-caret {
  width: 14px; flex: none;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  font-size: 11px;
  display: inline-flex; align-items: center; justify-content: center;
}
.dsh-files-caret-icon { transition: transform 0.15s var(--ds-ease-in-out, ease); }
.dsh-files-caret-icon-open { transform: rotate(90deg); }
.dsh-files-caret-busy { color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-files-icon {
  flex: none;
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-file-icon {
  flex: none; display: block;
  width: 15px; height: 15px;
  object-fit: contain;
  user-select: none;
  pointer-events: none;
}
.dsh-files-row-dir > .dsh-files-icon,
.dsh-files-icon-svg { color: inherit; }
.dsh-files-badge {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 16px; height: 14px;
  padding: 0 3px;
  border-radius: 3px;
  font-size: 8px; font-weight: 700; line-height: 1;
  letter-spacing: 0.2px;
  font-family: inherit;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08);
}
.dsh-files-name { overflow: hidden; text-overflow: ellipsis; }
.dsh-files-main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.dsh-files-workspace { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.dsh-files-terminal-panel {
  /* flex-basis instead of height: participates in the column layout and can
     never push the status bar (the last main child) out of view. */
  flex: 0 0 32%;
  min-height: 120px; max-height: 55%;
  border-top: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-bg-base, #141416);
  display: flex; flex-direction: column;
}
.dsh-files-terminal-panel-hidden { display: none; }
.dsh-files-terminal-panel > .dsh-terminal { flex: 1; min-height: 0; }
.dsh-terminal { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--dsw-alias-bg-base, #141416); }
.dsh-terminal-tabs {
  display: flex; align-items: stretch; gap: 2px;
  padding: 4px 6px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  overflow-x: auto; flex: none;
}
.dsh-terminal-tab {
  display: flex; align-items: center; gap: 6px;
  padding: 4px 10px; cursor: pointer;
  border-radius: 6px 6px 0 0;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  max-width: 200px;
  border: 1px solid transparent; border-bottom: none;
  font-size: 12px;
}
.dsh-terminal-tab:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-terminal-tab-active {
  background: var(--dsw-alias-bg-base, #141416);
  border-color: var(--dsw-alias-border-l1, #2a2a2e);
  color: var(--dsw-alias-label-primary, #fff);
}
.dsh-terminal-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-terminal-tab-count { font-size: 10px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-terminal-tab-close {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; color: var(--dsw-alias-label-tertiary, #9a9aa2);
  background: none; border: none; cursor: pointer; padding: 2px; border-radius: 4px;
}
.dsh-terminal-tab-close:hover { color: var(--dsw-alias-label-primary, #fff); background: rgba(255,255,255,0.1); }
.dsh-terminal-new, .dsh-terminal-split {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 12px;
  padding: 3px 6px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-terminal-new:hover, .dsh-terminal-split:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-terminal-split { margin-left: auto; }
.dsh-terminal-font {
  font: inherit; font-size: 11px;
  padding: 1px 4px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  cursor: pointer;
  max-width: 180px;
}
.dsh-terminal-body { flex: 1; display: flex; min-height: 0; }
.dsh-term-pane { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.dsh-term-pane + .dsh-term-pane { border-left: 1px solid var(--dsw-alias-border-l2, #2a2a2e); }
.dsh-term-pane-header {
  display: flex; align-items: center; gap: 6px;
  padding: 2px 8px; font-size: 11px; flex: none;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-term-pane-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-term-pane-close {
  margin-left: auto;
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; color: var(--dsw-alias-label-tertiary, #9a9aa2);
  background: none; border: none; cursor: pointer; padding: 2px; border-radius: 4px;
}
.dsh-term-pane-close:hover { color: var(--dsw-alias-label-primary, #fff); background: rgba(255,255,255,0.1); }
.dsh-term-host { flex: 1; min-height: 0; padding: 4px 0 0 4px; background: #1e1e1e; }
.dsh-term-host .xterm { height: 100%; }
.dsh-files-tabs {
  display: flex; align-items: stretch; gap: 2px;
  padding: 4px 6px 0;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  overflow-x: auto;
}
.dsh-files-tab {
  display: flex; align-items: center; gap: 6px;
  padding: 5px 10px; cursor: pointer;
  border-radius: 6px 6px 0 0;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  max-width: 200px;
  border: 1px solid transparent; border-bottom: none;
}
.dsh-files-tab:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-files-tab-active {
  background: var(--dsw-alias-bg-base, #141416);
  border-color: var(--dsw-alias-border-l1, #2a2a2e);
  color: var(--dsw-alias-label-primary, #fff);
}
.dsh-files-tab-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-files-tab-dirty { color: var(--dsw-alias-state-warning-primary, #e8b339); font-size: 10px; }
.dsh-files-tab-close {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; color: var(--dsw-alias-label-tertiary, #9a9aa2);
  background: none; border: none; cursor: pointer; padding: 2px; border-radius: 4px;
}
.dsh-files-tab-close:hover { color: var(--dsw-alias-label-primary, #fff); background: rgba(255,255,255,0.1); }
.dsh-files-statusbar {
  flex: none;
  display: flex; align-items: center;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border-top: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  min-height: 24px;
}
.dsh-status-item {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 0 10px; height: 100%; align-self: stretch;
  border-right: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis;
}
.dsh-status-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.05)); }
.dsh-status-path { max-width: 40%; min-width: 0; }
.dsh-files-status-right { margin-left: auto; display: flex; align-items: center; gap: 6px; padding: 0 8px; }
.dsh-files-search {
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  display: flex; flex-direction: column; max-height: 45%;
}
.dsh-files-search-bar {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-files-search-prefix { color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 14px; }
.dsh-files-search-input {
  flex: 1; min-width: 0;
  font: inherit; font-size: 13px;
  padding: 4px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-bg-base, #141416);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  outline: none;
}
.dsh-files-search-input:focus { border-color: var(--dsw-alias-state-info-primary, #4d9fff); }
.dsh-files-search-busy { color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 12px; }
.dsh-files-search-close {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; padding: 3px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-search-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-search-results { overflow: auto; }
.dsh-files-search-hit {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 12px; cursor: pointer;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-files-search-hit:hover, .dsh-files-search-hit-active { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-files-search-hit-icon {
  flex: none; min-width: 20px; text-align: center;
  font-size: 9px; font-weight: 700;
  padding: 1px 4px; border-radius: 3px;
  background: var(--dsw-alias-border-l2, #2a2a2e);
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-search-hit-name { flex: none; font-weight: 500; color: var(--dsw-alias-label-primary, #e4e4e7); }
.dsh-files-search-hit-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-files-search-empty, .dsh-files-search-truncated {
  padding: 10px 14px; font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-tree-panel { display: flex; flex-direction: column; min-height: 0; flex: 1; }
.dsh-activitybar {
  width: 44px; flex: none;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  padding: 6px 0;
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border-right: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-activitybar-btn {
  width: 34px; height: 34px;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; background: none; cursor: pointer; border-radius: 8px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-activitybar-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-activitybar-btn-active {
  background: var(--dsw-alias-interactive-bg-active, rgba(255,255,255,0.1));
  color: var(--dsw-alias-label-primary, #fff);
}
.dsh-activitybar-icon-wrap { position: relative; display: inline-flex; }
.dsh-activitybar-badge {
  position: absolute; top: -5px; right: -9px;
  min-width: 15px; height: 15px;
  display: inline-flex; align-items: center; justify-content: center;
  padding: 0 3px;
  border-radius: 8px;
  font-size: 9px; font-weight: 700; line-height: 1;
  background: var(--dsw-alias-state-info-primary, #4d9fff);
  color: #fff;
}
.dsh-files-git-panel {
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  display: flex; flex-direction: column; max-height: 55%;
  min-height: 0;
}
.dsh-git { position: relative; display: flex; flex-direction: column; min-height: 0; height: 100%; flex: 1; }
.dsh-git-branch-btn {
  display: inline-flex; align-items: center; gap: 5px;
  font: inherit; font-size: 12px; font-weight: 600;
  padding: 2px 6px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-primary, #e4e4e7);
}
.dsh-git-branch-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-git-sync-label { font-size: 10px; font-weight: 400; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-branch-menu {
  /* Floating overlay like the "…" menus — never pushes content down. */
  position: absolute; top: 32px; left: 8px; z-index: 40;
  width: 260px; max-height: 60%;
  display: flex; flex-direction: column;
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0,0,0,0.35);
}
.dsh-git-branch-menu-title { padding: 4px 12px; font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-branch-list { overflow: auto; }
.dsh-git-branch-item {
  display: flex; align-items: center; gap: 7px;
  padding: 3px 12px; font-size: 12px; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-git-branch-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-git-branch-item-current { color: var(--dsw-alias-label-primary, #fff); font-weight: 600; }
.dsh-git-branch-item-mark { width: 12px; color: var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-git-branch-create { display: flex; align-items: center; gap: 6px; padding: 5px 12px; }
.dsh-git-conflict-banner {
  padding: 4px 12px; font-size: 12px;
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5534b) 15%, transparent);
  color: var(--dsw-alias-state-error-primary, #e5534b);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-toolbar {
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
  padding: 4px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
}
.dsh-git-toolbar-btn {
  font: inherit; font-size: 11px;
  padding: 2px 8px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-git-toolbar-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-toolbar-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-git-toolbar-btn-cancel { color: var(--dsw-alias-state-error-primary, #e5534b); border-color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-git-entry-conflict { background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5534b) 10%, transparent); }
.dsh-git-conflict-mark {
  flex: none; font-size: 10px; font-weight: 700;
  padding: 1px 5px; border-radius: 4px;
  background: var(--dsw-alias-state-error-primary, #e5534b);
  color: #fff;
}
.dsh-git-entry-discard {
  flex: none; font: inherit; font-size: 11px; line-height: 1;
  padding: 2px 5px; border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-entry-discard:hover { background: var(--dsw-alias-state-error-primary, #e5534b); color: #fff; border-color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-git-history {
  flex: none; display: flex; flex-direction: column; min-height: 0;
  border-top: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-history-resizer {
  flex: none; height: 5px; cursor: row-resize;
  background: transparent;
}
.dsh-git-history-resizer:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); }
.dsh-git-history-head {
  display: flex; align-items: center; gap: 4px;
  padding: 2px 12px 2px 6px;
  font-size: 11px; font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.4px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  cursor: pointer; user-select: none;
}
.dsh-git-history-head:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.04)); }
.dsh-git-history-title { flex: none; }
.dsh-git-history .dsh-git-log {
  flex: 1; min-height: 0;
  max-height: none; border-bottom: none;
}
.dsh-git-log {
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  max-height: 30%; overflow: auto;
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
}
.dsh-git-log-item { display: flex; align-items: center; gap: 7px; padding: 2px 12px 2px 6px; font-size: 11px; color: var(--dsw-alias-label-secondary, #c8c8cc); cursor: pointer; }
.dsh-git-log-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-git-log-commit { border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e); }
.dsh-git-log-files { padding: 2px 0 6px; background: var(--dsw-alias-bg-base, #141416); }
.dsh-git-log-loading { padding: 3px 12px 3px 24px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-log-hash { flex: none; color: var(--dsw-alias-state-info-primary, #4d9fff); font-family: var(--dsw-font-mono, Consolas, monospace); }
.dsh-git-log-subject { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-git-header {
  display: flex; align-items: center; gap: 8px;
  padding: 5px 10px; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-branch { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; color: var(--dsw-alias-label-primary, #e4e4e7); }
.dsh-git-count { color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 11px; }
.dsh-git-refresh {
  margin-left: auto;
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; padding: 3px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-refresh:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-refresh:disabled { opacity: 0.5; cursor: default; }
.dsh-git-header-spacer { flex: 1; }
.dsh-git-sync-btn {
  display: inline-flex; align-items: center; gap: 3px;
  font: inherit; font-size: 11px; font-weight: 600;
  padding: 2px 6px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-sync-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-sync-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-git-sync-arrow { font-size: 10px; }
.dsh-git-more-btn {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 14px; line-height: 1;
  padding: 2px 7px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-more-btn:hover, .dsh-git-more-btn-open { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-more-menu {
  position: absolute; top: 30px; right: 8px; z-index: 40;
  min-width: 190px; padding: 4px;
  display: flex; flex-direction: column;
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0,0,0,0.35);
}
.dsh-git-more-item {
  font: inherit; font-size: 12px; text-align: left;
  padding: 4px 10px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-git-more-item:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-more-item:disabled { opacity: 0.5; cursor: default; }
.dsh-git-menu-divider { height: 1px; margin: 4px 8px; background: var(--dsw-alias-border-l1, #2a2a2e); }
.dsh-git-error {
  padding: 4px 12px; font-size: 12px;
  color: var(--dsw-alias-state-error-primary, #e5534b);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5534b) 12%, transparent);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-groups { flex: 1; overflow: auto; min-height: 0; padding: 4px 0 8px; }
.dsh-git-empty-state { padding: 16px 12px; text-align: center; font-size: 12px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-group-head {
  display: flex; align-items: center; gap: 4px;
  padding: 2px 12px 2px 6px;
  font-size: 11px; font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.4px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  user-select: none;
}
.dsh-git-group-chevron {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 2px; border-radius: 4px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-group-chevron:hover { color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-group-title-text { flex: none; }
.dsh-git-group-count {
  flex: none; font-size: 10px; font-weight: 600;
  padding: 0 6px; border-radius: 9px;
  background: var(--dsw-alias-border-l2, #2a2a2e);
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-group-head-actions { margin-left: auto; display: inline-flex; gap: 2px; opacity: 0; transition: opacity 0.1s; }
.dsh-git-group-head:hover .dsh-git-group-head-actions { opacity: 1; }
.dsh-git-group-head-action {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 12px; line-height: 1;
  padding: 2px 6px; border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-group-head-action:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-group-head-action:disabled { opacity: 0.5; cursor: default; }
.dsh-git-lists { flex: 1; overflow: auto; min-height: 0; }
.dsh-git-group { padding: 4px 0; }
.dsh-git-group-title {
  padding: 3px 12px; font-size: 11px; font-weight: 600;
  text-transform: uppercase; letter-spacing: 0.4px;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-group-empty { padding: 2px 12px 6px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-entry {
  display: flex; align-items: center; gap: 7px;
  padding: 3px 12px 3px 24px; cursor: pointer; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-git-entry:hover, .dsh-git-entry-active { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-git-entry-actions { margin-left: auto; display: inline-flex; gap: 4px; opacity: 0; transition: opacity 0.1s; }
.dsh-git-entry:hover .dsh-git-entry-actions, .dsh-git-entry-active .dsh-git-entry-actions { opacity: 1; }
.dsh-git-entry-badge {
  flex: none; min-width: 20px; text-align: center;
  font-size: 9px; font-weight: 700;
  padding: 1px 4px; border-radius: 3px;
  background: var(--dsw-alias-border-l2, #2a2a2e);
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-entry-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-git-letter {
  flex: none; font-size: 10px; font-weight: 700;
  min-width: 12px; text-align: center;
}
.dsh-git-letter-staged { color: var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-git-letter-unstaged { color: var(--dsw-alias-state-warning-primary, #e8b339); }
.dsh-git-letter-untracked { color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-letter-deleted { color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-git-entry-action {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 12px; line-height: 1;
  padding: 2px 6px; border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-git-entry-action:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-git-diff {
  border-top: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
  display: flex; flex-direction: column; max-height: 40%;
}
.dsh-git-diff-title {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 12px; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  background: var(--dsw-alias-bg-base, #141416);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-diff-mode { font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-git-open {
  margin-left: auto;
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px;
  padding: 2px 6px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-git-open:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-git-diff-body {
  flex: 1; overflow: hidden; min-height: 0;
  background: var(--dsw-alias-bg-base, #141416);
}
.dsh-git-commit {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-git-commit-input {
  flex: 1; min-width: 0; resize: none;
  font: inherit; font-size: 12px; line-height: 1.45;
  padding: 5px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-bg-base, #141416);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  outline: none;
}
.dsh-git-commit-input:focus { border-color: var(--dsw-alias-state-info-primary, #4d9fff); }
.dsh-git-commit-row {
  display: flex; align-items: center; justify-content: flex-end; gap: 6px;
}
.dsh-git-commit-btn {
  font: inherit; font-size: 12px;
  padding: 4px 12px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  cursor: pointer;
}
.dsh-git-commit-btn:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover, #2a2a2e); }
.dsh-git-commit-btn:disabled { opacity: 0.5; cursor: default; }
.dsh-git-commit-wrap { position: relative; }
/* The commit box sits at the top now, so the menu drops downward. */
.dsh-git-commit-menu {
  position: absolute; right: 8px; top: calc(100% + 4px); z-index: 40;
  min-width: 160px; padding: 4px;
  display: flex; flex-direction: column;
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0,0,0,0.35);
}
.dsh-grep { display: flex; flex-direction: column; min-height: 0; height: 100%; }
.dsh-grep-bar { padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e); display: flex; flex-direction: column; gap: 5px; }
.dsh-grep-row { display: flex; align-items: center; gap: 6px; }
.dsh-grep-prefix { color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 13px; flex: none; }
.dsh-grep-input {
  flex: 1; min-width: 0;
  font: inherit; font-size: 12px;
  padding: 4px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-bg-base, #141416);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  outline: none;
}
.dsh-grep-input:focus { border-color: var(--dsw-alias-state-info-primary, #4d9fff); }
.dsh-grep-busy { color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 12px; }
.dsh-grep-opts { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-opt { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; }
.dsh-grep-opt input { accent-color: var(--dsw-alias-state-info-primary, #4d9fff); }
.dsh-grep-count { margin-left: auto; }
.dsh-grep-replace-all {
  font: inherit; font-size: 11px;
  padding: 2px 8px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  cursor: pointer;
}
.dsh-grep-replace-all:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover, #2a2a2e); }
.dsh-grep-replace-all:disabled { opacity: 0.5; cursor: default; }
.dsh-grep-results { flex: 1; overflow: auto; min-height: 0; }
.dsh-grep-empty, .dsh-grep-truncated { padding: 10px 14px; font-size: 12px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-icon-btn {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px; line-height: 1;
  padding: 3px; border-radius: 5px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-grep-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-grep-icon-btn:disabled { opacity: 0.4; cursor: default; }
.dsh-grep-context {
  font: inherit; font-size: 11px;
  padding: 1px 3px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  cursor: pointer;
}
.dsh-grep-confirm { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary, #c8c8cc); }
.dsh-grep-confirm-yes, .dsh-grep-confirm-no {
  font: inherit; font-size: 11px;
  padding: 1px 8px; border-radius: 5px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-primary, #e4e4e7);
}
.dsh-grep-confirm-yes:hover, .dsh-grep-confirm-no:hover { background: var(--dsw-alias-button-floating-hover, #2a2a2e); }
.dsh-grep-excludes { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-excludes-label { flex: none; }
.dsh-grep-excludes-input {
  flex: 1; min-width: 0;
  font: inherit; font-size: 11px;
  padding: 2px 6px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-bg-base, #141416);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  outline: none;
}
.dsh-grep-excludes-input:focus { border-color: var(--dsw-alias-state-info-primary, #4d9fff); }
.dsh-grep-file { border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e); }
.dsh-grep-file-head {
  display: flex; align-items: center; gap: 7px;
  padding: 4px 10px; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  background: var(--dsw-alias-bg-elevated, #1b1b1e);
  cursor: pointer;
}
.dsh-grep-file-chevron { flex: none; width: 10px; font-size: 9px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-file-badge {
  flex: none; min-width: 20px; text-align: center;
  font-size: 9px; font-weight: 700;
  padding: 1px 4px; border-radius: 3px;
  background: var(--dsw-alias-border-l2, #2a2a2e);
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-grep-file-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-grep-file-count { font-size: 10px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-replace-file {
  font: inherit; font-size: 11px;
  padding: 1px 7px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-grep-replace-file:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-grep-replace-file:disabled { opacity: 0.5; cursor: default; }
.dsh-grep-hit {
  display: flex; gap: 8px; align-items: center;
  padding: 2px 10px 2px 14px; cursor: pointer; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-grep-hit:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); }
.dsh-grep-hit-context { opacity: 0.55; cursor: default; }
.dsh-grep-hit-context:hover { background: none; }
.dsh-grep-hit-line { flex: none; min-width: 28px; text-align: right; font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-grep-hit-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--dsw-font-mono, Consolas, "Courier New", monospace); font-size: 11px; }
.dsh-grep-mark {
  background: var(--dsw-alias-state-warning-primary, #e8b339);
  color: #1b1b1e;
  border-radius: 2px;
  padding: 0 1px;
}
.dsh-grep-hit-replace {
  flex: none;
  font: inherit; font-size: 10px;
  padding: 0 5px; border-radius: 4px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  opacity: 0;
}
.dsh-grep-hit:hover .dsh-grep-hit-replace { opacity: 1; }
.dsh-grep-hit-replace:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-status-right { display: flex; align-items: center; gap: 10px; }
.dsh-files-dirty-hint { color: var(--dsw-alias-state-warning-primary, #e8b339); }
.dsh-files-save-error { color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-files-editor { flex: 1; min-height: 0; background: var(--dsw-alias-bg-base, #1e1e1e); }
.dsh-files-editor-wrap { position: relative; width: 100%; height: 100%; display: flex; }
.dsh-files-editor-wrap-preview .dsh-files-editor-host { flex: 1 1 55%; min-width: 0; }
.dsh-files-diff { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.dsh-files-diff-title {
  display: flex; align-items: center; gap: 8px;
  padding: 4px 10px; font-size: 12px;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  background: var(--dsw-alias-bg-base, #141416);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #2a2a2e);
}
.dsh-files-diff-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-files-diff-mode { flex: none; font-size: 11px; color: var(--dsw-alias-label-tertiary, #9a9aa2); }
.dsh-files-diff-actions { flex: none; display: inline-flex; gap: 4px; }
.dsh-files-diff-close {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px;
  padding: 2px 6px; border-radius: 5px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-diff-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-diff-host { flex: 1; min-height: 0; }
.dsh-files-editor-host { width: 100%; height: 100%; }
.dsh-files-markdown-preview {
  flex: 1 1 45%; min-width: 0; overflow: auto;
  background: var(--dsw-alias-bg-base, #141416);
  border-left: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  padding: 12px 16px;
  font-size: 13px;
}
.dsh-files-markdown-preview > * { max-width: 100%; }
.dsh-files-loading-overlay, .dsh-files-error-overlay {
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #141416) 70%, transparent);
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
  font-size: 13px; z-index: 5;
}
.dsh-files-error-overlay { color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-files-empty, .dsh-files-loading, .dsh-files-error {
  padding: 24px; text-align: center;
  color: var(--dsw-alias-label-tertiary, #9a9aa2); font-size: 13px;
}
.dsh-files-error { color: var(--dsw-alias-state-error-primary, #e5534b); }
.dsh-files-header-action {
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 13px; line-height: 1;
  padding: 4px; border-radius: 6px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-secondary, #c8c8cc);
}
.dsh-files-header-action:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-header-action[aria-pressed="true"] {
  background: var(--dsw-alias-interactive-bg-active, rgba(255,255,255,0.1));
  color: var(--dsw-alias-label-primary, #fff);
}
/* ── whole-workbench themes: data-wb-theme on the overlay cascades these
   variable sets over every dsw-alias color used in the drawer ── */
.dsh-files-overlay[data-wb-theme="vs-dark"],
.dsh-files-overlay[data-wb-theme="hc-black"] {
  --dsw-alias-bg-base: #1e1e1e;
  --dsw-alias-bg-elevated: #252526;
  --dsw-alias-label-primary: #e4e4e7;
  --dsw-alias-label-secondary: #c8c8cc;
  --dsw-alias-label-tertiary: #9a9aa2;
  --dsw-alias-border-l1: #333333;
  --dsw-alias-border-l2: #3c3c3c;
  --dsw-alias-interactive-bg-hover: rgba(255,255,255,0.08);
  --dsw-alias-interactive-bg-active: rgba(255,255,255,0.12);
  --dsw-alias-button-floating-fill: #2d2d30;
  --dsw-alias-button-floating-hover: #3c3c3f;
  --dsw-alias-state-success-primary: #89d185;
  --dsw-alias-state-warning-primary: #cca700;
  --dsw-alias-state-error-primary: #f14c4c;
  --dsw-alias-state-info-primary: #3794ff;
}
.dsh-files-overlay[data-wb-theme="one-dark"] {
  --dsw-alias-bg-base: #282c34;
  --dsw-alias-bg-elevated: #21252b;
  --dsw-alias-label-primary: #abb2bf;
  --dsw-alias-label-secondary: #9aa1ad;
  --dsw-alias-label-tertiary: #7f848e;
  --dsw-alias-border-l1: #3b4048;
  --dsw-alias-border-l2: #4b5263;
  --dsw-alias-interactive-bg-hover: rgba(255,255,255,0.07);
  --dsw-alias-interactive-bg-active: rgba(255,255,255,0.11);
  --dsw-alias-button-floating-fill: #2c313a;
  --dsw-alias-button-floating-hover: #3a4049;
  --dsw-alias-state-success-primary: #98c379;
  --dsw-alias-state-warning-primary: #e5c07b;
  --dsw-alias-state-error-primary: #e06c75;
  --dsw-alias-state-info-primary: #61afef;
}
.dsh-files-overlay[data-wb-theme="vs"] {
  --dsw-alias-bg-base: #ffffff;
  --dsw-alias-bg-elevated: #f3f3f3;
  --dsw-alias-label-primary: #1f1f1f;
  --dsw-alias-label-secondary: #3b3b3b;
  --dsw-alias-label-tertiary: #6e6e6e;
  --dsw-alias-border-l1: #e5e5e5;
  --dsw-alias-border-l2: #d4d4d4;
  --dsw-alias-interactive-bg-hover: rgba(0,0,0,0.06);
  --dsw-alias-interactive-bg-active: rgba(0,0,0,0.1);
  --dsw-alias-button-floating-fill: #f3f3f3;
  --dsw-alias-button-floating-hover: #e8e8e8;
  --dsw-alias-state-success-primary: #107c10;
  --dsw-alias-state-warning-primary: #b89500;
  --dsw-alias-state-error-primary: #d13438;
  --dsw-alias-state-info-primary: #0078d4;
}
.dsh-files-overlay[data-wb-theme="github-light"] {
  --dsw-alias-bg-base: #ffffff;
  --dsw-alias-bg-elevated: #f6f8fa;
  --dsw-alias-label-primary: #1f2328;
  --dsw-alias-label-secondary: #424a53;
  --dsw-alias-label-tertiary: #656d76;
  --dsw-alias-border-l1: #d8dee4;
  --dsw-alias-border-l2: #c8d1da;
  --dsw-alias-interactive-bg-hover: rgba(9,30,66,0.08);
  --dsw-alias-interactive-bg-active: rgba(9,30,66,0.13);
  --dsw-alias-button-floating-fill: #f6f8fa;
  --dsw-alias-button-floating-hover: #eaeef2;
  --dsw-alias-state-success-primary: #1a7f37;
  --dsw-alias-state-warning-primary: #9a6700;
  --dsw-alias-state-error-primary: #cf222e;
  --dsw-alias-state-info-primary: #0969da;
}
.dsh-files-overlay {
  position: absolute; inset: 0; z-index: 30;
  pointer-events: auto;
  background: color-mix(in srgb, var(--dsw-alias-bg-base, #141416) 55%, transparent);
  display: flex; justify-content: flex-end;
}
.dsh-files-drawer {
  height: 100%;
  position: relative;
  overflow: hidden;
  background: var(--dsw-alias-bg-base, #141416);
  border-left: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  box-shadow: -12px 0 32px rgba(0,0,0,0.35);
  display: flex; flex-direction: column; min-height: 0;
}
.dsh-files-drawer > .dsh-files { flex: 1; min-height: 0; }
.dsh-files-resizer {
  position: absolute; left: -5px; top: 0; bottom: 0;
  width: 10px; cursor: col-resize; z-index: 10;
  touch-action: none;
}
.dsh-files-resizer::after {
  content: ""; position: absolute; left: 4px; top: 0; bottom: 0;
  width: 2px; border-radius: 1px;
  background: transparent;
  transition: background 0.15s var(--ds-ease-in-out, ease);
}
.dsh-files-resizer:hover::after,
.dsh-files-resizer:active::after {
  background: var(--dsw-alias-state-info-primary, #4d9fff);
}
.dsh-files-sidebar-title { display: flex; align-items: center; gap: 8px; }
.dsh-files-sidebar-title-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-files-close {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 14px; line-height: 1;
  padding: 3px; border-radius: 6px;
  border: none; background: none; cursor: pointer;
  color: var(--dsw-alias-label-tertiary, #9a9aa2);
}
.dsh-files-close:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06)); color: var(--dsw-alias-label-primary, #fff); }
.dsh-files-status-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; display: inline-flex; align-items: center; gap: 6px; }
.dsh-lsp-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; display: inline-block; }
.dsh-lsp-dot-idle, .dsh-lsp-dot-connecting { background: var(--dsw-alias-state-warning-primary, #e8b339); }
.dsh-lsp-dot-analyzing { background: var(--dsw-alias-state-warning-primary, #e8b339); animation: dsh-lsp-pulse 1.2s ease-in-out infinite; }
.dsh-lsp-dot-ready { background: var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-lsp-dot-error { background: var(--dsw-alias-state-error-primary, #e5534b); }
@keyframes dsh-lsp-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
.dsh-files-disk-hint {
  display: inline-flex; align-items: center; gap: 5px;
  color: var(--dsw-alias-state-warning-primary, #e8b339);
}
.dsh-files-reload {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; padding: 2px 4px; border-radius: 4px;
  border: none; background: none; cursor: pointer;
  color: inherit;
}
.dsh-files-reload:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.08)); }
.dsh-files-preview-toggle {
  font: inherit; font-size: 11px;
  padding: 2px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  cursor: pointer;
}
.dsh-files-preview-toggle:hover { background: var(--dsw-alias-button-floating-hover, #2a2a2e); }
.dsh-files-preview-toggle-active {
  border-color: var(--dsw-alias-state-info-primary, #4d9fff);
  color: var(--dsw-alias-label-primary, #fff);
}
.dsh-files-theme {
  font: inherit; font-size: 11px;
  padding: 1px 4px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-secondary, #c8c8cc);
  cursor: pointer;
  max-width: 130px;
}
.dsh-files-save {
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px;
  padding: 2px 6px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2, #2a2a2e);
  background: var(--dsw-alias-button-floating-fill, #232326);
  color: var(--dsw-alias-label-primary, #e4e4e7);
  cursor: pointer;
}
.dsh-files-save:hover:not(:disabled) { background: var(--dsw-alias-button-floating-hover, #2a2a2e); }
.dsh-files-save:disabled { opacity: 0.5; cursor: default; }
`;
	document.head.append(style);
	ctx.plugin(filesToolview);
}

// ── Files explorer tab: file tree + editable Monaco editor ──

const FS_BASE = "/monaco-fs";

function fsUrl(path, sessionId) {
	const sep2 = path.includes("?") ? "&" : "?";
	return `${FS_BASE}${path}${sep2}sessionId=${encodeURIComponent(sessionId ?? "")}`;
}

async function fsFetch(path, sessionId, options) {
	const res = await fetch(fsUrl(path, sessionId), options);
	let body;
	try {
		body = await res.json();
	} catch {
		body = { ok: false, error: `HTTP ${res.status}` };
	}
	if (!res.ok || body.ok !== true) throw new Error(body.error || `HTTP ${res.status}`);
	return body;
}

const fsList = (dirPath, sessionId, signal) => fsFetch(`/list?path=${encodeURIComponent(dirPath)}`, sessionId, { signal }).then((b) => b.entries);
const fsSearch = (query, sessionId, signal) => fsFetch(`/search?q=${encodeURIComponent(query)}`, sessionId, { signal }).then((b) => ({ results: b.results, truncated: b.truncated }));
const fsRead = (filePath, sessionId, signal) => fsFetch(`/read?path=${encodeURIComponent(filePath)}`, sessionId, { signal }).then((b) => ({ text: b.text, mtimeMs: b.mtimeMs }));

// ── git API ──
// Note: git routes live under /monaco-git, NOT /monaco-fs — do not route
// through fsUrl/fsFetch (which prepend FS_BASE).

function gitUrl(path, sessionId) {
	const sep2 = path.includes("?") ? "&" : "?";
	return `/monaco-git${path}${sep2}sessionId=${encodeURIComponent(sessionId ?? "")}`;
}

async function gitFetch(path, sessionId, options) {
	const res = await fetch(gitUrl(path, sessionId), options);
	let body;
	try {
		body = await res.json();
	} catch {
		body = { ok: false, error: `HTTP ${res.status}` };
	}
	if (!res.ok || body.ok !== true) throw new Error(body.error || `HTTP ${res.status}`);
	return body;
}

const gitStatus = (sessionId) => gitFetch("/status", sessionId).then((b) => b);
const gitDiff = (path, sessionId, cached) => gitFetch(`/diff?path=${encodeURIComponent(path)}${cached ? "&cached=1" : ""}`, sessionId).then((b) => b.diff);
const gitStage = (path, sessionId) => gitFetch("/stage", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) });
const gitUnstage = (path, sessionId) => gitFetch("/unstage", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) });
const gitCommit = (message, sessionId) => gitFetch("/commit", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });
const gitDiscard = (path, sessionId) => gitFetch("/discard", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) });
const gitStageAll = (sessionId) => gitFetch("/stage-all", sessionId, { method: "POST" });
const gitDiscardAll = (sessionId) => gitFetch("/discard-all", sessionId, { method: "POST" });
const gitUnstageAll = (sessionId) => gitFetch("/unstage-all", sessionId, { method: "POST" });
const gitPull = (sessionId) => gitFetch("/pull", sessionId, { method: "POST" });
const gitPush = (sessionId) => gitFetch("/push", sessionId, { method: "POST" });
const gitSync = (sessionId) => gitFetch("/sync", sessionId, { method: "POST" });
const gitCommitPush = (message, sessionId) => gitFetch("/commit-push", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });
const gitCommitSync = (message, sessionId) => gitFetch("/commit-sync", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });
const gitBranches = (sessionId) => gitFetch("/branches", sessionId).then((b) => b.branches ?? []);
const gitCheckout = (branch, sessionId) => gitFetch("/checkout", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ branch }) });
const gitBranchCreate = (name, sessionId) => gitFetch("/branch-create", sessionId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
const gitLog = (sessionId) => gitFetch("/log", sessionId).then((b) => b.commits ?? []);
const gitLogFiles = (hash, sessionId) => gitFetch(`/log-files?hash=${encodeURIComponent(hash)}`, sessionId).then((b) => b.files ?? []);
const gitCommitDiff = (hash, path, sessionId) => gitFetch(`/commit-diff?hash=${encodeURIComponent(hash)}&path=${encodeURIComponent(path)}`, sessionId).then((b) => b.diff);
const fsWrite = (filePath, text, sessionId) => fetch(fsUrl("/write", sessionId), {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ path: filePath, text, sessionId: sessionId ?? "" })
}).then(async (res) => {
	let body;
	try {
		body = await res.json();
	} catch {
		body = { ok: false, error: `HTTP ${res.status}` };
	}
	if (!res.ok || body.ok !== true) throw new Error(body.error || `HTTP ${res.status}`);
	return body;
});

function clsx(...parts) {
	return parts.filter(Boolean).join(" ");
}

// ── persisted explorer state: survives drawer close/reopen ──
// Keyed by session workspace so switching sessions never leaks state, while
// closing the drawer keeps the tree expansion and open files intact.

const explorerState = {
	// Per-session, not per-root: several sessions may share one workspace, and
	// each session keeps its own file tabs, active file, tree expansion, etc.
	bySession: /* @__PURE__ */ new Map() // sessionId -> { root, openFiles, activePath, expanded: Set, children: Map, touched, preview, diffView }
};

function explorerStateFor(sessionId, root) {
	if (!root) return null;
	const key = sessionId ?? "";
	let entry = explorerState.bySession.get(key);
	if (entry === void 0) {
		entry = { root, openFiles: [], activePath: null, expanded: /* @__PURE__ */ new Set(), children: /* @__PURE__ */ new Map(), touched: false, preview: void 0, diffView: null };
		explorerState.bySession.set(key, entry);
	}
	entry.root = root;
	return entry;
}

/**
 * Panel UI state keyed by session (workspace): GitPanel and GrepPanel are
 * conditionally rendered (unmount on activity-bar switches and remounts), so
 * their local state lives here instead — switching views or workspaces never
 * resets them.
 */
const panelState = {
	bySession: /* @__PURE__ */ new Map() // sessionId -> { git: {...}, grep: {...} }
};

function panelEntryFor(sessionId) {
	const sid = sessionId ?? "";
	let entry = panelState.bySession.get(sid);
	if (entry === void 0) {
		entry = {
			git: { collapsed: {}, logExpanded: {}, logFiles: {}, commitMsg: "", showLog: false, commits: [] },
			grep: { query: "", replaceText: "", caseSensitive: false, wholeWord: false, useRegex: false, context: 0, excludes: DEFAULT_EXCLUDES, includes: "", collapsed: {} }
		};
		panelState.bySession.set(sid, entry);
	}
	return entry;
}

// ── file-type badges: brand-colored extension marks (GitHub-style) ──

const FILE_BADGES = {
	cs: { text: "CS", bg: "#68217a", fg: "#ffffff" },
	fs: { text: "FS", bg: "#378bba", fg: "#ffffff" },
	vb: { text: "VB", bg: "#945db7", fg: "#ffffff" },
	ts: { text: "TS", bg: "#3178c6", fg: "#ffffff" },
	tsx: { text: "TS", bg: "#3178c6", fg: "#ffffff" },
	js: { text: "JS", bg: "#f7df1e", fg: "#000000" },
	jsx: { text: "JS", bg: "#f7df1e", fg: "#000000" },
	mjs: { text: "JS", bg: "#f7df1e", fg: "#000000" },
	cjs: { text: "JS", bg: "#f7df1e", fg: "#000000" },
	py: { text: "PY", bg: "#3776ab", fg: "#ffd43b" },
	pyi: { text: "PY", bg: "#3776ab", fg: "#ffd43b" },
	go: { text: "GO", bg: "#00add8", fg: "#ffffff" },
	rs: { text: "RS", bg: "#dea584", fg: "#000000" },
	java: { text: "JAVA", bg: "#b07219", fg: "#ffffff" },
	kt: { text: "KT", bg: "#7f52ff", fg: "#ffffff" },
	kts: { text: "KT", bg: "#7f52ff", fg: "#ffffff" },
	scala: { text: "SCALA", bg: "#dc322f", fg: "#ffffff" },
	rb: { text: "RB", bg: "#cc342d", fg: "#ffffff" },
	php: { text: "PHP", bg: "#777bb3", fg: "#ffffff" },
	swift: { text: "SWIFT", bg: "#f05138", fg: "#ffffff" },
	dart: { text: "DART", bg: "#0175c2", fg: "#ffffff" },
	lua: { text: "LUA", bg: "#000080", fg: "#ffffff" },
	pl: { text: "PL", bg: "#0298c3", fg: "#ffffff" },
	r: { text: "R", bg: "#276dc3", fg: "#ffffff" },
	sh: { text: "SH", bg: "#89e051", fg: "#000000" },
	bash: { text: "SH", bg: "#89e051", fg: "#000000" },
	ps1: { text: "PS1", bg: "#012456", fg: "#ffffff" },
	pwsh: { text: "PS1", bg: "#012456", fg: "#ffffff" },
	bat: { text: "BAT", bg: "#c1f12e", fg: "#000000" },
	cmd: { text: "CMD", bg: "#c1f12e", fg: "#000000" },
	json: { text: "{}", bg: "#8bc34a", fg: "#ffffff" },
	jsonc: { text: "{}", bg: "#8bc34a", fg: "#ffffff" },
	yaml: { text: "YAML", bg: "#cb171e", fg: "#ffffff" },
	yml: { text: "YAML", bg: "#cb171e", fg: "#ffffff" },
	toml: { text: "TOML", bg: "#9c4221", fg: "#ffffff" },
	ini: { text: "INI", bg: "#6e7781", fg: "#ffffff" },
	env: { text: "ENV", bg: "#6e7781", fg: "#ffffff" },
	xml: { text: "XML", bg: "#0060ac", fg: "#ffffff" },
	csproj: { text: "XML", bg: "#0060ac", fg: "#ffffff" },
	props: { text: "XML", bg: "#0060ac", fg: "#ffffff" },
	targets: { text: "XML", bg: "#0060ac", fg: "#ffffff" },
	resx: { text: "XML", bg: "#0060ac", fg: "#ffffff" },
	xaml: { text: "XAML", bg: "#0c54c2", fg: "#ffffff" },
	html: { text: "HTML", bg: "#e34f26", fg: "#ffffff" },
	htm: { text: "HTML", bg: "#e34f26", fg: "#ffffff" },
	css: { text: "CSS", bg: "#1572b6", fg: "#ffffff" },
	scss: { text: "SCSS", bg: "#c6538c", fg: "#ffffff" },
	less: { text: "LESS", bg: "#1d365d", fg: "#ffffff" },
	md: { text: "MD", bg: "#519aba", fg: "#ffffff" },
	mdx: { text: "MDX", bg: "#1b1f24", fg: "#fcb32d" },
	sql: { text: "SQL", bg: "#e38c00", fg: "#ffffff" },
	graphql: { text: "GQL", bg: "#e10098", fg: "#ffffff" },
	gql: { text: "GQL", bg: "#e10098", fg: "#ffffff" },
	proto: { text: "PROTO", bg: "#ff5c00", fg: "#ffffff" },
	dockerfile: { text: "DOCKER", bg: "#2496ed", fg: "#ffffff" },
	docker: { text: "DOCKER", bg: "#2496ed", fg: "#ffffff" },
	tf: { text: "TF", bg: "#844fba", fg: "#ffffff" },
	terraform: { text: "TF", bg: "#844fba", fg: "#ffffff" },
	hcl: { text: "HCL", bg: "#844fba", fg: "#ffffff" },
	gitignore: { text: "GIT", bg: "#f05033", fg: "#ffffff" },
	gitattributes: { text: "GIT", bg: "#f05033", fg: "#ffffff" },
	lock: { text: "LOCK", bg: "#6e7781", fg: "#ffffff" },
	txt: { text: "TXT", bg: "#6e7781", fg: "#ffffff" },
	log: { text: "LOG", bg: "#6e7781", fg: "#ffffff" },
	cfg: { text: "CFG", bg: "#6e7781", fg: "#ffffff" },
	conf: { text: "CONF", bg: "#6e7781", fg: "#ffffff" },
	sln: { text: "SLN", bg: "#854cc7", fg: "#ffffff" },
	suo: { text: "SUO", bg: "#854cc7", fg: "#ffffff" },
	cshtml: { text: "RAZOR", bg: "#512bd4", fg: "#ffffff" },
	razor: { text: "RAZOR", bg: "#512bd4", fg: "#ffffff" },
	cpp: { text: "C++", bg: "#00599c", fg: "#ffffff" },
	cc: { text: "C++", bg: "#00599c", fg: "#ffffff" },
	hpp: { text: "C++", bg: "#00599c", fg: "#ffffff" },
	c: { text: "C", bg: "#555555", fg: "#ffffff" },
	h: { text: "H", bg: "#a074c4", fg: "#ffffff" },
	objc: { text: "OC", bg: "#438eff", fg: "#ffffff" },
	shader: { text: "SHADER", bg: "#6e7781", fg: "#ffffff" },
	pdf: { text: "PDF", bg: "#e02626", fg: "#ffffff" },
	zip: { text: "ZIP", bg: "#6e7781", fg: "#ffffff" },
	tar: { text: "TAR", bg: "#6e7781", fg: "#ffffff" },
	gz: { text: "GZ", bg: "#6e7781", fg: "#ffffff" },
	png: { text: "IMG", bg: "#6e7781", fg: "#ffffff" },
	jpg: { text: "IMG", bg: "#6e7781", fg: "#ffffff" },
	jpeg: { text: "IMG", bg: "#6e7781", fg: "#ffffff" },
	gif: { text: "IMG", bg: "#6e7781", fg: "#ffffff" },
	svg: { text: "SVG", bg: "#ffb13b", fg: "#000000" },
	ico: { text: "ICO", bg: "#6e7781", fg: "#ffffff" },
	csx: { text: "CS", bg: "#68217a", fg: "#ffffff" }
};

const DEFAULT_FILE_BADGE = { bg: "#6e7781", fg: "#ffffff" };

/** Brand badge for a file path: mapped by extension, else the extension itself. */
function fileBadgeFor(path) {
	if (typeof path !== "string") return null;
	const base = path.split(/[\\/]/).pop() ?? path;
	if (base === ".gitignore" || base === ".gitattributes" || base === ".dockerignore") {
		return FILE_BADGES[base.slice(1)] ?? DEFAULT_FILE_BADGE;
	}
	const dot = base.lastIndexOf(".");
	if (dot <= 0 || dot === base.length - 1) return DEFAULT_FILE_BADGE;
	const ext = base.slice(dot + 1).toLowerCase();
	const known = FILE_BADGES[ext];
	if (known !== void 0) return known;
	return { text: ext.slice(0, 4).toUpperCase(), ...DEFAULT_FILE_BADGE };
}

// ── file/folder icons: vscode-icons SVGs over jsDelivr CDN ──
// Names verified to exist in https://github.com/vscode-icons/vscode-icons
// (icons/*.svg). Unmapped or failed loads fall back to the brand badge.

const FILE_ICON_BASE = "https://cdn.jsdelivr.net/gh/vscode-icons/vscode-icons@master/icons";

/** Extension → vscode-icons asset name (only entries verified on the CDN). */
const FILE_ICON_MAP = {
	cs: "file_type_csharp", vb: "file_type_vb",
	ts: "file_type_typescript", tsx: "file_type_reactts", mts: "file_type_typescript", cts: "file_type_typescript",
	js: "file_type_js", jsx: "file_type_reactjs", mjs: "file_type_js", cjs: "file_type_js",
	py: "file_type_python", pyi: "file_type_python",
	go: "file_type_go", rs: "file_type_rust",
	java: "file_type_java", kt: "file_type_kotlin", kts: "file_type_kotlin",
	scala: "file_type_scala", php: "file_type_php",
	swift: "file_type_swift", lua: "file_type_lua", r: "file_type_r",
	sh: "file_type_shell", bash: "file_type_shell",
	ps1: "file_type_powershell", pwsh: "file_type_powershell",
	bat: "file_type_bat", cmd: "file_type_bat",
	json: "file_type_json", jsonc: "file_type_json",
	yaml: "file_type_yaml", yml: "file_type_yaml",
	toml: "file_type_toml", ini: "file_type_ini",
	xml: "file_type_xml", csproj: "file_type_csproj", props: "file_type_csproj", targets: "file_type_csproj",
	resx: "file_type_xml", xaml: "file_type_xaml",
	html: "file_type_html", htm: "file_type_html",
	css: "file_type_css", scss: "file_type_scss", less: "file_type_less",
	md: "file_type_markdown", mdx: "file_type_markdown",
	sql: "file_type_sql", graphql: "file_type_graphql", gql: "file_type_graphql",
	dockerfile: "file_type_docker", docker: "file_type_docker",
	tf: "file_type_terraform", terraform: "file_type_terraform", hcl: "file_type_terraform",
	gitignore: "file_type_git", gitattributes: "file_type_git",
	txt: "file_type_text", log: "file_type_text", cfg: "file_type_text", conf: "file_type_text",
	sln: "file_type_sln",
	cshtml: "file_type_razor", razor: "file_type_razor",
	cpp: "file_type_cpp", cc: "file_type_cpp", hpp: "file_type_cpp",
	c: "file_type_c", h: "file_type_c",
	pdf: "file_type_pdf", zip: "file_type_zip", tar: "file_type_zip", gz: "file_type_zip",
	png: "file_type_image", jpg: "file_type_image", jpeg: "file_type_image",
	gif: "file_type_image", ico: "file_type_image", svg: "file_type_svg",
	webp: "file_type_image", bmp: "file_type_image",
	mp3: "file_type_audio", wav: "file_type_audio", ogg: "file_type_audio", flac: "file_type_audio",
	mp4: "file_type_video", webm: "file_type_video", mov: "file_type_video", avi: "file_type_video",
	woff: "file_type_font", woff2: "file_type_font", ttf: "file_type_font", otf: "file_type_font", eot: "file_type_font",
	wasm: "file_type_wasm", vue: "file_type_vue", gradle: "file_type_gradle"
};

const iconDataCache = /* @__PURE__ */ new Map(); // asset name -> dataURL | null (null = failed)
const iconLoadQueue = /* @__PURE__ */ new Map(); // asset name -> Promise<string|null>

/** Fetch one SVG as a data URL; caches both hits and misses (null). */
function loadFileIcon(name) {
	if (iconDataCache.has(name)) return Promise.resolve(iconDataCache.get(name) ?? null);
	const queued = iconLoadQueue.get(name);
	if (queued) return queued;
	const promise = (async () => {
		try {
			const res = await fetch(`${FILE_ICON_BASE}/${name}.svg`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const blob = await res.blob();
			const dataUrl = await new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => resolve(String(reader.result ?? ""));
				reader.onerror = () => reject(reader.error);
				reader.readAsDataURL(blob);
			});
			iconDataCache.set(name, dataUrl || null);
			return dataUrl || null;
		} catch (error) {
			iconDataCache.set(name, null);
			return null;
		} finally {
			iconLoadQueue.delete(name);
		}
	})();
	iconLoadQueue.set(name, promise);
	return promise;
}

/** File-type icon: colored vscode-icons SVG, brand-badge fallback. */
function FileTypeIcon({ path, size }) {
	const name = fileIconNameFor(path);
	const known = name !== null && iconDataCache.has(name);
	const cached = known ? iconDataCache.get(name) : void 0;
	const [src, setSrc] = useState(cached === void 0 ? null : cached ?? null);
	const [failed, setFailed] = useState(name === null || (known && cached === null));
	useEffect(() => {
		if (!name || failed || src !== null) return;
		let alive = true;
		loadFileIcon(name).then((dataUrl) => {
			if (!alive) return;
			if (dataUrl) setSrc(dataUrl);
			else setFailed(true);
		});
		return () => { alive = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [name]);
	if (src) return h("img", { className: "dsh-files-file-icon", src, alt: "", draggable: false, style: size ? { width: size, height: size } : null });
	if (failed) {
		const badge = fileBadgeFor(path);
		return h("span", { className: "dsh-files-badge", style: { background: badge.bg, color: badge.fg } }, badge.text);
	}
	return h("span", { className: "dsh-files-icon" }, h(Primitives.IconCodeOutline16, { size: 14 }));
}

/** Folder icon: vscode-icons default folder, open/closed variants. */
function FolderTypeIcon({ open }) {
	const name = open ? "default_folder_opened" : "default_folder";
	const known = iconDataCache.has(name);
	const cached = known ? iconDataCache.get(name) : void 0;
	const [src, setSrc] = useState(cached === void 0 ? null : cached ?? null);
	const [failed, setFailed] = useState(known && cached === null);
	useEffect(() => {
		if (failed || src !== null) return;
		let alive = true;
		loadFileIcon(name).then((dataUrl) => {
			if (!alive) return;
			if (dataUrl) setSrc(dataUrl);
			else setFailed(true);
		});
		return () => { alive = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [name]);
	if (src) return h("img", { className: "dsh-files-file-icon", src, alt: "", draggable: false });
	if (failed) return h(open ? Primitives.IconFolderOpen16 : Primitives.IconFolderClose16, { size: 15, className: "dsh-files-icon-svg" });
	return h("span", { className: "dsh-files-icon" }, h(open ? Primitives.IconFolderOpen16 : Primitives.IconFolderClose16, { size: 15, className: "dsh-files-icon-svg" }));
}

/** vscode-icons asset name for a path, or null (badge fallback). */
function fileIconNameFor(path) {
	if (typeof path !== "string") return null;
	const base = path.split(/[\\/]/).pop() ?? path;
	if (base === ".gitignore" || base === ".gitattributes" || base === ".dockerignore") {
		return FILE_ICON_MAP[base.slice(1)] ?? null;
	}
	const dot = base.lastIndexOf(".");
	if (dot <= 0 || dot === base.length - 1) return null;
	return FILE_ICON_MAP[base.slice(dot + 1).toLowerCase()] ?? null;
}

/** One row in the file tree: name, kind, expandable state, children. */
function TreeNode({ node, depth, activePath, onOpen, sessionId, store }) {
	// The workspace root starts expanded on first sight (saves one click);
	// once the user touches expansion, the persisted state wins.
	const initiallyExpanded = store
		? store.expanded.has(node.path) || (depth === 0 && node.kind === "dir" && !store.touched)
		: depth === 0 && node.kind === "dir";
	const [expanded, setExpanded] = useState(initiallyExpanded);
	const [children, setChildren] = useState(store?.children.get(node.path) ?? null);
	const [busy, setBusy] = useState(false);

	// Auto-load children whenever the node is expanded but not listed yet
	// (covers the initially-expanded workspace root).
	useEffect(() => {
		if (!expanded || children !== null) return;
		let alive = true;
		setBusy(true);
		fsList(node.path, sessionId).then((listed) => {
			if (!alive) return;
			if (store) store.children.set(node.path, listed);
			setChildren(listed);
		}).catch((error) => {
			console.error("[dsh-workbench] list failed:", error);
			if (!alive) return;
			if (store) store.children.set(node.path, []);
			setChildren([]);
		}).finally(() => {
			if (alive) setBusy(false);
		});
		return () => { alive = false; };
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [expanded, node.path, sessionId]);

	const toggle = async (event) => {
		if (event?.stopPropagation) event.stopPropagation();
		if (node.kind !== "dir") return;
		if (store) store.touched = true;
		const next = !expanded;
		setExpanded(next);
		if (store) {
			if (next) store.expanded.add(node.path);
			else store.expanded.delete(node.path);
			schedulePersist();
		}
	};

	const click = () => {
		if (node.kind === "file") onOpen(node.path);
		else toggle();
	};

	const isActive = node.kind === "file" && node.path === activePath;
	const caret = node.kind === "dir"
		? h(Primitives.IconTriangleRightFill14, {
			size: 10,
			className: clsx("dsh-files-caret-icon", expanded && "dsh-files-caret-icon-open")
		})
		: null;
	const fileIcon = node.kind === "dir"
		? h(FolderTypeIcon, { open: expanded })
		: h(FileTypeIcon, { path: node.path });
	return h("div", { className: "dsh-files-node" },
		h("div", {
			className: clsx("dsh-files-row", isActive && "dsh-files-row-active", node.kind === "dir" && "dsh-files-row-dir"),
			style: { paddingLeft: 8 + depth * 14 },
			role: "treeitem",
			"aria-expanded": node.kind === "dir" ? expanded : undefined,
			onClick: click
		},
			h("span", { className: "dsh-files-caret" },
				busy ? h("span", { className: "dsh-files-caret-busy" }, "…") : caret),
			h("span", { className: "dsh-files-icon" }, fileIcon),
			h("span", { className: "dsh-files-name" }, node.name)
		),
		node.kind === "dir" && expanded
			? h("div", { className: "dsh-files-children" },
				children === null ? null : children.map((child) => h(TreeNode, {
					key: child.path,
					node: child,
					depth: depth + 1,
					activePath,
					onOpen,
					sessionId,
					store
				})))
			: null
	);
}

/** Full-screen Files tab: left tree, right Monaco editor with tabs. */
function FilesView(props) {
	const [root, setRoot] = useState(null);
	const [rootError, setRootError] = useState(null);
	const [treeVersion, setTreeVersion] = useState(0); // bump to force a tree re-list
	// Drawer visibility: polling loops (tree / mtime / git) pause while the
	// drawer is hidden — the component stays mounted (terminal pty!), only
	// the network activity stops. Declared early: several effects below
	// reference it in their dependency arrays.
	const [drawerOpen, setDrawerOpen] = useState(drawerState.open);
	useEffect(() => subscribeDrawer(() => setDrawerOpen(drawerState.open)), []);
	// Set when the user opens a file before the workspace root has loaded;
	// the root effect then skips restoring stored state (files/diff view)
	// so it cannot clobber the user's just-made choice.
	const userOpenedBeforeRootRef = useRef(false);
	const [activePath, setActivePathState] = useState(null);
	const [openFiles, setOpenFilesState] = useState([]); // [{ path, text, dirty, savedText }]
	const [saveError, setSaveError] = useState(null);
	const [monaco, monacoError] = useMonaco();
	const editorHostRef = useRef(null);
	const { sessionId, cwd, onClose } = props;

	// Module-level store bound to the current workspace root; survives drawer
	// close/reopen. A ref keeps the current store stable across renders.
	const storeRef = useRef(null);

	// Load the root and restore the persisted state for this workspace.
	useEffect(() => {
		setRoot(null);
		setRootError(null);
		setSaveError(null);
		userOpenedBeforeRootRef.current = false;
		fsFetch("/root", sessionId).then((b) => {
			setRoot(b.root);
			// Always point the LSP at the best root we have: the real session
			// cwd when resolvable, else the fallback. Waiting forever for a
			// "real" root leaves the LSP permanently uninitialized when the
			// session has no cwd; a later root change rebuilds cleanly.
			lsp.setWorkspaceRoot(b.root);
			lsp.setFileLoader((path) => fsRead(path, sessionId).then((r) => r.text));
			const store = explorerStateFor(sessionId, b.root);
			storeRef.current = store;
			if (store) {
				// The user may have opened a file while the root was still
				// loading (drawer just opened): restoring the stored files /
				// diff view would clobber that choice (e.g. resurrecting a
				// stale diff over the freshly opened file).
				if (!userOpenedBeforeRootRef.current) {
					setOpenFilesState(store.openFiles);
					setActivePathState(store.activePath);
					setPreviewState(store.preview ?? false);
					setDiffViewState(store.diffView ?? null);
					// Oversized unsaved buffers could not be snapshotted:
					// surface that instead of silently dropping the edits.
					if (store.openFiles.some((f) => f.lostUnsaved === true)) {
						setSaveError("部分文件的未保存内容因超过快照上限未恢复，已从磁盘重新加载");
					}
					// Reload the contents of files restored from a snapshot.
					store.openFiles.filter((f) => f.loading).forEach((f) => {
						fsRead(f.path, sessionId).then(({ text, mtimeMs }) => {
							setOpenFilesState((cur) => cur.map((x) => x.path === f.path ? { ...x, text, dirty: false, savedText: text, mtimeMs, loading: false, diskChanged: false } : x));
						}).catch((error) => {
							setOpenFilesState((cur) => cur.map((x) => x.path === f.path ? { ...x, loading: false, readError: error.message } : x));
						});
					});
					// Dirty buffers restored from the snapshot: keep the unsaved
					// text but learn the disk baseline for save/dirty tracking.
					store.openFiles.filter((f) => f.dirty === true).forEach((f) => {
						fsRead(f.path, sessionId).then(({ text, mtimeMs }) => {
							setOpenFilesState((cur) => cur.map((x) => x.path === f.path ? { ...x, savedText: text, mtimeMs, diskChanged: false } : x));
						}).catch(() => {});
					});
				} else {
					// The user already opened files before the root arrived:
					// adopt that state into the store so it persists — and
					// clear the stale stored diffView/preview (their UI state
					// was never applied, so they must not be written back).
					setOpenFilesState((cur) => {
						if (storeRef.current) storeRef.current.openFiles = cur;
						return cur;
					});
					setActivePathState((cur) => {
						if (storeRef.current) storeRef.current.activePath = cur;
						return cur;
					});
					setDiffViewState((cur) => {
						if (storeRef.current) storeRef.current.diffView = cur;
						return cur;
					});
					setPreviewState((cur) => {
						if (storeRef.current) storeRef.current.preview = cur;
						return cur;
					});
				}
			}
			// A chat file link may have opened the drawer: honor the pending
			// path once the workspace root is known.
			const pending = drawerState.pendingOpenPath;
			if (pending) {
				drawerState.pendingOpenPath = null;
				const resolved = isAbsolutePath(pending) ? pending : joinPath(b.root, pending);
				openFile(resolved);
			}
		}).catch((e) => setRootError(e.message));
	}, [sessionId, cwd]);

	// Keep the store's file list in sync whenever it changes (open/close/edit).
	useEffect(() => {
		if (storeRef.current) storeRef.current.openFiles = openFiles;
		schedulePersist();
	}, [openFiles]);
	useEffect(() => {
		if (storeRef.current) storeRef.current.activePath = activePath;
		schedulePersist();
	}, [activePath]);

	const setActivePath = (next) => {
		if (typeof next === "function") {
			setActivePathState((cur) => {
				const resolved = next(cur);
				if (storeRef.current) storeRef.current.activePath = resolved;
				return resolved;
			});
		} else {
			if (storeRef.current) storeRef.current.activePath = next;
			setActivePathState(next);
		}
	};

	const setOpenFiles = (updater) => {
		setOpenFilesState((current) => {
			const next = typeof updater === "function" ? updater(current) : updater;
			if (storeRef.current) storeRef.current.openFiles = next;
			return next;
		});
	};

	const openFile = (path, line) => {
		if (typeof line === "number") pendingLineRef.current = line;
		// Opening a file leaves any diff view (a persisted diffView would
		// otherwise keep the editor area stuck on the old diff).
		userOpenedBeforeRootRef.current = true;
		setDiffView(null);
		setActivePath(path);
		// VSCode-like: markdown opens into preview mode, unless the user has
		// explicitly switched this workspace's markdown to edit mode (the
		// persisted per-workspace preview preference wins over the default).
		// Non-markdown files only flip the local state — they must NOT write
		// the persisted preference (that would erase the md preference).
		if (mapLang(path) === "markdown") setPreview(storeRef.current?.preview !== false);
		else setPreviewState(false);
		setOpenFiles((current) => {
			if (current.some((f) => f.path === path)) return current;
			return [...current, { path, text: "", dirty: false, savedText: "", mtimeMs: null, loading: true }];
		});
		fsRead(path, sessionId).then(({ text, mtimeMs }) => {
			setOpenFiles((current) => current.map((f) => f.path === path ? { ...f, text, dirty: false, savedText: text, mtimeMs, loading: false, diskChanged: false } : f));
		}).catch((error) => {
			console.error("[dsh-workbench] read failed:", error);
			setOpenFiles((current) => current.map((f) => f.path === path ? { ...f, loading: false, readError: error.message } : f));
		});
	};

	const closeFile = (path) => {
		const file = openFiles.find((f) => f.path === path);
		if (file?.dirty && !window.confirm(`"${path.split(/[\\/]/).pop()}" 有未保存的更改，确定关闭？`)) return;
		setOpenFiles((current) => current.filter((f) => f.path !== path));
		setActivePath((currentActive) => {
			if (currentActive !== path) return currentActive;
			const rest = openFiles.filter((f) => f.path !== path);
			return rest.length > 0 ? rest[rest.length - 1].path : null;
		});
	};

	const saveFileRef = useRef(null);
	const savePathRef = useRef(null);
	const saveFile = async (path) => {
		const file = openFiles.find((f) => f.path === path);
		if (!file) return;
		setSaveError(null);
		try {
			// Prefer the live editor buffer: the model always holds the newest
			// content even if a stale closure captured an older openFiles
			// (Ctrl+S bound at editor-creation time). Never write "" because a
			// placeholder entry had not finished loading.
			let text = file.text;
			const model = editorRef.current?.getModel();
			if (model && lsp.modelPath?.(model) === path) text = model.getValue();
			if (typeof text !== "string" || text.length === 0 && file.text.length > 0) text = file.text;
			const { mtimeMs } = await fsWrite(path, text, sessionId);
			setOpenFiles((current) => current.map((f) => f.path === path ? { ...f, text, dirty: false, savedText: text, mtimeMs, diskChanged: false } : f));
			if (monaco && editorRef.current?.getModel()) lsp.lspDidSave(monaco, editorRef.current.getModel());
			drawerState.gitDirty = true;
			for (const listener of drawerState.listeners) listener();
		} catch (error) {
			setSaveError(`保存失败: ${error.message}`);
		}
	};
	saveFileRef.current = saveFile;

	// Re-read a file from disk, honoring a dirty editor buffer by discarding the local changes (the user asked to reload).
	const reloadFromDisk = async (path) => {
		const file = openFiles.find((f) => f.path === path);
		if (!file) return;
		try {
			const { text, mtimeMs } = await fsRead(path, sessionId);
			setOpenFiles((current) => current.map((f) => f.path === path ? { ...f, text, dirty: false, savedText: text, mtimeMs, loading: false, diskChanged: false } : f));
		} catch (error) {
			setSaveError(`重新加载失败: ${error.message}`);
		}
	};

	// Clear the tree's cached listings and re-mount it so external file
	// changes (created/deleted/renamed on disk) become visible.
	const refreshTree = () => {
		const store = storeRef.current;
		if (store) store.children.clear();
		setTreeVersion((v) => v + 1);
	};

	// Lightweight disk-change detection: poll the root listing; when its
	// signature differs from the cached one, refresh the tree.
	useEffect(() => {
		if (!root || !drawerOpen) return;
		const timer = window.setInterval(async () => {
			try {
				const entries = await fsList(root, sessionId);
				const cached = storeRef.current?.children.get(root);
				const sig = (list) => (list ?? []).map((e) => `${e.kind}:${e.name}`).join("|");
				if (cached && sig(cached) !== sig(entries)) refreshTree();
			} catch { /* transient read error: skip this tick */ }
		}, 10000);
		return () => window.clearInterval(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [root, sessionId, drawerOpen]);

	const active = openFiles.find((f) => f.path === activePath) ?? null;
	savePathRef.current = activePath;
	// Latest sessionId for long-lived editor closures (F12 jump loads etc.).
	const sessionIdRef = useRef(sessionId);
	sessionIdRef.current = sessionId;
	const pendingLineRef = useRef(null);
	const lang = active ? mapLang(active.path) : undefined;
	const editorRef = useRef(null);
	const isMarkdown = active ? mapLang(active.path) === "markdown" : false;
	// Preview/diff-view persist per workspace in the explorer store; the
	// store loads asynchronously, so the root effect re-seeds these states.
	const [preview, setPreviewState] = useState(false);
	const [diffView, setDiffViewState] = useState(null); // { path, revA, revB, label } — right-side Monaco diff view
	const setPreview = (value) => {
		setPreviewState(value);
		if (storeRef.current) storeRef.current.preview = value;
		schedulePersist();
	};
	const setDiffView = (value) => {
		setDiffViewState(value);
		if (storeRef.current) storeRef.current.diffView = value;
		schedulePersist();
	};
	const diffEditorHostRef = useRef(null);
	const diffEditorRef = useRef(null);
	const diffSeqRef = useRef(0);
	const [theme, setTheme] = useState(drawerState.theme);
	useEffect(() => subscribeDrawer(() => setTheme(drawerState.theme)), []);
	// A global replace may have rewritten a file that is open here: pull the
	// updated buffer from the shared store so the editor shows the result.
	useEffect(() => subscribeDrawer(() => {
		if (!drawerState.filesDirty) return;
		drawerState.filesDirty = false;
		const store = storeRef.current;
		if (!store) return;
		setOpenFilesState([...store.openFiles]);
	}), []);
	const [lspStatus, setLspStatus] = useState(lsp.getLspStatus());
	useEffect(() => lsp.onLspStatus(setLspStatus), []);
	const [lspStatuses, setLspStatuses] = useState(lsp.getLspStatuses());
	useEffect(() => lsp.onLspStatus(() => setLspStatuses(lsp.getLspStatuses())), []);
	const [activityView, setActivityView] = useState(drawerState.activityView);
	const [gitCount, setGitCount] = useState(drawerState.gitCount);
	useEffect(() => subscribeDrawer(() => setGitCount(drawerState.gitCount)), []);
	// Terminal visibility lives in module state: a FilesView remount (session
	// switch) must not hide the panel or forget that a terminal exists — the
	// pty keeps running in termRegistry regardless.
	const [terminalOpen, setTerminalOpenState] = useState(terminalState.open);
	const [terminalEverOpened, setTerminalEverOpenedState] = useState(terminalState.everOpened);
	const toggleTerminal = () => {
		terminalState.everOpened = true;
		terminalState.open = !terminalState.open;
		if (terminalState.open) drawerState.termFocusSeq++; // ask terminals to focus
		setTerminalEverOpenedState(true);
		setTerminalOpenState(terminalState.open);
		schedulePersist();
		for (const listener of drawerState.listeners) listener();
	};
	const setActivity = (view) => {
		drawerState.activityView = view;
		setActivityView(view);
		schedulePersist();
	};

	// Quick-open search (Ctrl+P): query state, results, and keyboard nav.
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchResults, setSearchResults] = useState([]);
	const [searchTruncated, setSearchTruncated] = useState(false);
	const [searchIndex, setSearchIndex] = useState(0);
	const [searchBusy, setSearchBusy] = useState(false);
	const searchInputRef = useRef(null);
	const searchSeqRef = useRef(0);

	// Ctrl+P: quick file search; Ctrl+`: toggle terminal; Ctrl+Shift+F:
	// global find; Ctrl+Shift+H: global find with replace (VSCode-style).
	// All of these open the drawer first when it is closed.
	useEffect(() => {
		const onKeyDown = (event) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
				event.preventDefault();
				event.stopPropagation();
				if (!drawerState.open) setFilesDrawer(true);
				setSearchOpen(true);
				setSearchQuery("");
				setSearchResults([]);
				setSearchIndex(0);
				window.setTimeout(() => searchInputRef.current?.focus(), 0);
			} else if ((event.ctrlKey || event.metaKey) && (event.key === "`" || event.key === "~")) {
				event.preventDefault();
				event.stopPropagation();
				if (!drawerState.open) setFilesDrawer(true);
				toggleTerminal();
			} else if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === "F" || event.key === "f")) {
				event.preventDefault();
				event.stopPropagation();
				if (!drawerState.open) setFilesDrawer(true);
				setActivity("search");
				drawerState.grepFocus = "find";
				for (const listener of drawerState.listeners) listener();
			} else if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === "H" || event.key === "h")) {
				event.preventDefault();
				event.stopPropagation();
				if (!drawerState.open) setFilesDrawer(true);
				setActivity("search");
				drawerState.grepFocus = "replace";
				for (const listener of drawerState.listeners) listener();
			} else if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === "G" || event.key === "g")) {
				// Ctrl+Shift+G: open Source Control view (VSCode shortcut).
				event.preventDefault();
				event.stopPropagation();
				if (!drawerState.open) setFilesDrawer(true);
				setActivity("git");
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Debounced search execution whenever the query changes while open.
	useEffect(() => {
		if (!searchOpen) return;
		const seq = ++searchSeqRef.current;
		const q = searchQuery.trim();
		if (q.length === 0) {
			setSearchResults([]);
			setSearchTruncated(false);
			setSearchIndex(0);
			setSearchBusy(false);
			return;
		}
		setSearchBusy(true);
		const timer = window.setTimeout(() => {
			fsSearch(q, sessionId).then(({ results, truncated }) => {
				if (searchSeqRef.current !== seq) return;
				setSearchResults(results);
				setSearchTruncated(truncated);
				setSearchIndex(0);
				setSearchBusy(false);
			}).catch((error) => {
				if (searchSeqRef.current !== seq) return;
				console.error("[dsh-workbench] search failed:", error);
				setSearchResults([]);
				setSearchBusy(false);
			});
		}, 150);
		return () => window.clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [searchOpen, searchQuery, sessionId]);

	const openSearchResult = (path) => {
		openFile(path);
		setSearchOpen(false);
		setSearchQuery("");
		setSearchResults([]);
	};

	// Poll the active file's mtime; when the disk copy changed, flag it so the
	// user can choose to reload (only surfaces when not dirty from our side).
	useEffect(() => {
		// mtimeMs === null means no disk baseline yet (e.g. a file opened via
		// F12 jump): comparing null against the real mtime would falsely flag
		// "disk changed", so skip those. Paused while the drawer is hidden.
		if (!active || !active.path || active.loading || active.mtimeMs === null || !drawerOpen) return;
		const timer = window.setInterval(() => {
			fsRead(active.path, sessionId).then(({ mtimeMs }) => {
				if (mtimeMs !== active.mtimeMs) {
					setOpenFiles((current) => current.map((f) => f.path === active.path ? { ...f, diskChanged: true } : f));
				}
			}).catch(() => {});
		}, 5000);
		return () => window.clearInterval(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [active?.path, active?.mtimeMs, drawerOpen]);

	// Create the Monaco editor ONCE (per mount / diff-view toggle). Switching
	// files only swaps models — recreating the editor per file caused visible
	// lag and flicker on every tab switch. The model carries the real file URI
	// so the LSP server can address it.
	useEffect(() => {
		if (!monaco || !editorHostRef.current) return;
		const editor = monaco.editor.create(editorHostRef.current, {
			readOnly: false,
			automaticLayout: true,
			minimap: { enabled: true },
			fontSize: 13,
			scrollBeyondLastLine: false,
			wordWrap: "off",
			folding: true,
			theme,
			tabSize: 4,
			insertSpaces: true,
			renderWhitespace: "selection",
			lineNumbersMinChars: 3
		});
		editorRef.current = editor;
		let changeTimer = null;
		const onChange = editor.onDidChangeModelContent(() => {
			const path = savePathRef.current; // latest active path (ref, not closure)
			const value = editor.getValue();
			setOpenFiles((current) => current.map((f) => f.path === path ? { ...f, text: value, dirty: value !== f.savedText } : f));
			// Debounce the LSP sync: full-text didChange per keystroke is
			// wasteful for large files (150ms window merges bursts).
			const model = editor.getModel();
			if (changeTimer !== null) clearTimeout(changeTimer);
			changeTimer = setTimeout(() => {
				changeTimer = null;
				if (model && monaco) lsp.lspDidChange(monaco, model);
			}, 150);
		});
		// Ctrl+S must see the LATEST saveFile/openFiles: the command is bound
		// once per editor, so capture through refs instead of closures.
		editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
			const path = savePathRef.current;
			saveFileRef.current?.(path);
		});
		// F12 go-to-definition: Monaco standalone lacks the VS Code
		// `editor.action.goToDefinition` command, so drive the LSP manually.
		editor.addCommand(monaco.KeyCode.F12, () => {
			lsp.goToDefinition(monaco, editor);
		});
		// A cross-file jump sets a new model on the editor: surface the
		// target as a normal open tab, loaded through the standard path so
		// it gets a real disk baseline (savedText/mtimeMs) for save & dirty
		// tracking — never bless cached-model content as "saved".
		editor.onDidChangeModel(() => {
			const m = editor.getModel();
			if (!m) return;
			const path = lsp.modelPath(m);
			if (!path) return;
			setOpenFiles((current) => {
				if (current.some((f) => f.path === path)) return current;
				return [...current, { path, text: m.getValue(), dirty: false, savedText: "", mtimeMs: null, loading: true }];
			});
			setActivePath(path);
			const sid = sessionIdRef.current;
			fsRead(path, sid).then(({ text, mtimeMs }) => {
				setOpenFiles((cur) => cur.map((f) => f.path === path ? { ...f, text, dirty: false, savedText: text, mtimeMs, loading: false, diskChanged: false } : f));
			}).catch((error) => {
				setOpenFiles((cur) => cur.map((f) => f.path === path ? { ...f, loading: false, readError: error.message } : f));
			});
		});
		return () => {
			if (changeTimer !== null) clearTimeout(changeTimer);
			onChange.dispose();
			editor.dispose();
			editorRef.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [monaco, Boolean(diffView), Boolean(active)]);

	// Bind the editor to the active file: reuse the cached model when
	// available (per-file URIs), sync content, and keep LSP doc lifecycle in
	// step (didClose old / didOpen new).
	useEffect(() => {
		const editor = editorRef.current;
		if (!editor || !monaco || !active || active.loading) return;
		const uri = monaco.Uri.from({
			scheme: "file",
			path: "/" + String(active.path).replace(/\\/g, "/").replace(/^\/+/, "")
		});
		let model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(active.text, mapLang(active.path), uri);
		lsp.attachModelPath(model, active.path);
		if (model.getValue() !== active.text) model.setValue(active.text);
		const prevModel = editor.getModel();
		if (prevModel && prevModel !== model) lsp.lspDidClose(monaco, prevModel);
		editor.setModel(model);
		lsp.lspDidOpen(monaco, model);
		// Jump to a requested line (global search results) once content is in.
		const line = pendingLineRef.current;
		if (typeof line === "number") {
			pendingLineRef.current = null;
			const maxLine = model.getLineCount() ?? line;
			const target = Math.min(Math.max(line, 1), maxLine);
			editor.revealLineInCenter(target);
			editor.setPosition({ lineNumber: target, column: 1 });
			editor.focus();
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [monaco, active?.path, active?.text, active?.loading, Boolean(diffView)]);

	// Apply the persisted theme whenever it changes.
	useEffect(() => {
		if (editorRef.current) editorRef.current.updateOptions({ theme });
	}, [theme]);

	// Right-side Monaco diff view (VSCode-style "open changes"): original side
	// is revA, modified side is revB. "worktree" reads the live file; "" means
	// "new file" (empty original). Recreated per diffView so the container is
	// always mounted when this runs.
	useEffect(() => {
		if (!monaco || !diffEditorHostRef.current || !diffView) return;
		const seq = ++diffSeqRef.current;
		const original = monaco.editor.createModel("", "text/plain");
		const modified = monaco.editor.createModel("", mapLang(diffView.path));
		// The modified side is a real workspace file: attach its path and
		// announce it to the LSP so hover/definition/references work inside
		// the diff view too (and no garbage inmemory:// URI reaches the wire).
		lsp.attachModelPath(modified, diffView.path);
		const editor = monaco.editor.createDiffEditor(diffEditorHostRef.current, {
			automaticLayout: true,
			readOnly: true,
			fontSize: 13,
			minimap: { enabled: false },
			theme,
			renderSideBySide: true,
			scrollBeyondLastLine: false,
			lineNumbersMinChars: 3
		});
		editor.setModel({ original, modified });
		diffEditorRef.current = editor;
		(async () => {
			const readRev = async (rev) => {
				if (rev === "worktree") {
					try {
						const r = await fsRead(diffView.path, sessionId);
						return r.text;
					} catch (error) {
						return `! ${error.message}`;
					}
				}
				if (!rev) return "";
				try {
					// /show-file lives under /monaco-git, so use gitFetch, not fsFetch.
					const b = await gitFetch(`/show-file?rev=${encodeURIComponent(rev)}&path=${encodeURIComponent(diffView.path)}`, sessionId);
					return b.text ?? "";
				} catch (error) {
					return `! ${error.message}`;
				}
			};
			const a = await readRev(diffView.revA);
			const b = await readRev(diffView.revB);
			if (seq !== diffSeqRef.current) return;
			original.setValue(a);
			modified.setValue(b);
			lsp.lspDidOpen(monaco, modified, "diff");
		})();
		return () => {
			diffSeqRef.current++;
			lsp.lspDidClose(monaco, modified, "diff");
			editor.dispose();
			original.dispose();
			modified.dispose();
			diffEditorRef.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [monaco, diffView]);

	useEffect(() => {
		diffEditorRef.current?.updateOptions({ theme });
	}, [theme]);

	const treeRoot = root
		? h(TreeNode, {
			key: treeVersion,
			node: { name: root.split(/[\\/]/).pop() || "workspace", path: root, kind: "dir" },
			depth: 0,
			activePath,
			onOpen: openFile,
			sessionId,
			store: storeRef.current
		})
		: null;

	return h("div", { className: "dsh-files" },
		rootError ? h("div", { className: "dsh-files-error" }, `无法访问文件系统: ${rootError}`) : null,
		h("div", { className: "dsh-activitybar", role: "toolbar", "aria-label": "活动栏" },
			h("button", {
				type: "button",
				className: clsx("dsh-activitybar-btn", activityView === "files" && "dsh-activitybar-btn-active"),
				title: "资源管理器",
				onClick: () => setActivity("files")
			}, h(Primitives.IconFolderOpenOutline16, { size: 20 })),
			h("button", {
				type: "button",
				className: clsx("dsh-activitybar-btn", activityView === "search" && "dsh-activitybar-btn-active"),
				title: "全局查找替换",
				onClick: () => setActivity("search")
			}, h(Primitives.IconSearchOutline16, { size: 20 })),
			h("button", {
				type: "button",
				className: clsx("dsh-activitybar-btn", activityView === "git" && "dsh-activitybar-btn-active"),
				title: "源代码管理 (Git)",
				onClick: () => setActivity("git")
			},
				h("span", { className: "dsh-activitybar-icon-wrap" },
					h(Primitives.IconBranchOutline16, { size: 20 }),
					gitCount > 0 ? h("span", { className: "dsh-activitybar-badge" }, gitCount > 99 ? "99+" : String(gitCount)) : null
				)
			),
			h("button", {
				type: "button",
				className: clsx("dsh-activitybar-btn", terminalOpen && "dsh-activitybar-btn-active"),
				title: "终端 (面板)",
				onClick: toggleTerminal
			}, h(Primitives.IconCodeOutline16, { size: 20 }))
		),
		h("div", { className: "dsh-files-sidebar" },
			activityView === "git"
				? h(GitPanel, { sessionId, open: drawerOpen, onOpenFile: openFile, onOpenDiff: setDiffView })
				: activityView === "search"
					? h(GrepPanel, { sessionId, onOpenFile: openFile })
					: h("div", { className: "dsh-files-tree-panel" },
						h("div", { className: "dsh-files-sidebar-title" },
							h("span", { className: "dsh-files-sidebar-title-text" }, root || "workspace"),
							h("button", {
								type: "button",
								className: "dsh-files-close",
								title: "刷新文件树",
								onClick: refreshTree
							}, h(Primitives.IconRefreshOutline16, { size: 13 })),
							typeof onClose === "function"
								? h("button", { type: "button", className: "dsh-files-close", onClick: onClose, title: "关闭 (Esc)" },
									h(Primitives.IconCloseOutline16, { size: 14 }))
								: null
						),
						h("div", { className: "dsh-files-tree", role: "tree" }, treeRoot || h("div", { className: "dsh-files-loading" }, "加载中…"))
					)
		),
		h("div", { className: "dsh-files-main" },
			h("div", { className: "dsh-files-workspace" },
				h("div", { className: "dsh-files-tabs" },
				openFiles.map((f) => h("div", {
					key: f.path,
					className: clsx("dsh-files-tab", f.path === activePath && "dsh-files-tab-active"),
					onClick: () => { setDiffView(null); setActivePath(f.path); }
				},
					h("span", { className: "dsh-files-tab-name" }, f.path.split(/[\\/]/).pop()),
					f.dirty ? h("span", { className: "dsh-files-tab-dirty" }, "●") : null,
					h("button", {
						className: "dsh-files-tab-close",
						type: "button",
						title: "关闭标签",
						onClick: (e) => { e.stopPropagation(); closeFile(f.path); }
					}, h(Primitives.IconCloseOutline16, { size: 12 }))
				))
			),
			searchOpen
				? h("div", { className: "dsh-files-search" },
					h("div", { className: "dsh-files-search-bar" },
						h("span", { className: "dsh-files-search-prefix" }, "⌕"),
						h("input", {
							ref: searchInputRef,
							className: "dsh-files-search-input",
							placeholder: "搜索文件… (Ctrl+P)",
							value: searchQuery,
							autoFocus: true,
							onChange: (e) => setSearchQuery(e.target.value),
							onKeyDown: (e) => {
								if (e.key === "Escape") {
									e.stopPropagation();
									e.nativeEvent.stopImmediatePropagation?.();
									setSearchOpen(false);
									setSearchQuery("");
								} else if (e.key === "ArrowDown") {
									e.preventDefault();
									setSearchIndex((i) => Math.min(i + 1, searchResults.length - 1));
								} else if (e.key === "ArrowUp") {
									e.preventDefault();
									setSearchIndex((i) => Math.max(i - 1, 0));
								} else if (e.key === "Enter") {
									const hit = searchResults[searchIndex];
									if (hit) openSearchResult(hit.path);
								}
							}
						}),
						searchBusy ? h("span", { className: "dsh-files-search-busy" }, "…") : null,
						h("button", {
							type: "button",
							className: "dsh-files-search-close",
							title: "关闭 (Esc)",
							onClick: () => { setSearchOpen(false); setSearchQuery(""); }
						}, h(Primitives.IconCloseOutline16, { size: 13 }))
					),
					h("div", { className: "dsh-files-search-results" },
						searchQuery.trim().length === 0
							? h("div", { className: "dsh-files-search-empty" }, "输入文件名开始搜索")
							: searchResults.length === 0 && !searchBusy
								? h("div", { className: "dsh-files-search-empty" }, "无匹配文件")
								: searchResults.map((hit, index) => h("div", {
									key: hit.path,
									className: clsx("dsh-files-search-hit", index === searchIndex && "dsh-files-search-hit-active"),
									onClick: () => openSearchResult(hit.path),
									onMouseEnter: () => setSearchIndex(index)
								},
									h("span", { className: "dsh-files-search-hit-icon" }, fileBadgeFor(hit.path).text),
									h("span", { className: "dsh-files-search-hit-name" }, hit.name),
									h("span", { className: "dsh-files-search-hit-path" }, hit.path)
								)),
						searchTruncated ? h("div", { className: "dsh-files-search-truncated" }, "结果过多，已截断") : null
					)
				)
				: null,
			h("div", { className: "dsh-files-editor" },
				diffView
					? h("div", { className: "dsh-files-diff" },
						h("div", { className: "dsh-files-diff-title" },
							h("span", { className: "dsh-files-diff-path" }, diffView.path),
							h("span", { className: "dsh-files-diff-mode" }, diffView.label),
							h("span", { className: "dsh-files-diff-actions" },
								h("button", {
									type: "button",
									className: "dsh-git-open",
									title: "打开文件",
									onClick: () => { setDiffView(null); openFile(diffView.path); }
								}, h(Primitives.IconRightUpOutline16, { size: 13 })),
								h("button", {
									type: "button",
									className: "dsh-files-diff-close",
									title: "关闭 diff",
									onClick: () => setDiffView(null)
								}, h(Primitives.IconCloseOutline16, { size: 13 }))
							)
						),
						monaco
							? h("div", { className: "dsh-files-diff-host", ref: diffEditorHostRef })
							: monacoError
								? h("div", { className: "dsh-files-error" }, `Monaco 加载失败: ${monacoError.message}`)
								: h("div", { className: "dsh-files-loading" }, "加载 Monaco 编辑器…")
					)
					: !active
						? h("div", { className: "dsh-files-empty" }, "从左侧选择文件开始编辑")
						: monacoError
							? h("div", { className: "dsh-files-error" }, `Monaco 加载失败: ${monacoError.message}`)
							: monaco
								? h("div", { className: clsx("dsh-files-editor-wrap", preview && "dsh-files-editor-wrap-preview") },
									h("div", { className: "dsh-files-editor-host", ref: editorHostRef }),
									preview && isMarkdown && !active.loading
										? h("div", { className: "dsh-files-markdown-preview" },
											h(Primitives.MarkdownText, { text: active.text }))
										: null,
									active.loading
										? h("div", { className: "dsh-files-loading-overlay" }, "加载文件内容…")
										: null,
									active.readError
										? h("div", { className: "dsh-files-error-overlay" }, `读取失败: ${active.readError}`)
										: null
								)
								: h("div", { className: "dsh-files-loading" }, "加载 Monaco 编辑器…")
				)
			),
			// Terminal mounts on first open and stays mounted so its pty
			// processes survive; later toggles only hide/show the panel.
			terminalEverOpened
				? h("div", {
					className: clsx("dsh-files-terminal-panel", !terminalOpen && "dsh-files-terminal-panel-hidden"),
					"aria-hidden": !terminalOpen || void 0
				},
					h(TerminalView, { sessionId })
				)
				: null,
		// VSCode-style status bar: always at the very bottom of the drawer,
		// below the editor AND the terminal panel. Left: LSP + file; right:
		// hints, preview toggle, theme, save.
		h("div", { className: "dsh-files-statusbar" },
			h("span", {
				className: "dsh-status-item",
				title: `语言服务 (LSP): ${lspStatus}\n${Object.entries(lspStatuses).map(([url, s]) => `${url.includes("lsp-ts") ? "TypeScript" : "C#"}: ${s}`).join("\n") || "（未启动）"}`
			},
				h("span", { className: clsx("dsh-lsp-dot", `dsh-lsp-dot-${lspStatus}`) }),
				h("span", null, `LSP: ${lspStatus}`)
			),
			h("span", { className: "dsh-status-item dsh-status-path", title: active?.path ?? "" },
				h("span", null, active ? active.path.split(/[\\/]/).pop() : "未打开文件")
			),
			h("span", { className: "dsh-files-status-right" },
				active && active.diskChanged
					? h("span", { className: "dsh-status-item dsh-files-disk-hint" },
						"磁盘已变更",
						h("button", {
							type: "button",
							className: "dsh-files-reload",
							title: "从磁盘重新加载",
							onClick: () => reloadFromDisk(active.path)
						}, h(Primitives.IconRefreshOutline16, { size: 13 }))
					)
					: null,
				active && active.dirty ? h("span", { className: "dsh-status-item dsh-files-dirty-hint" }, "未保存 · Ctrl+S") : null,
				saveError ? h("span", { className: "dsh-status-item dsh-files-save-error" }, saveError) : null,
				isMarkdown
					? h("button", {
						type: "button",
						className: clsx("dsh-files-preview-toggle", preview && "dsh-files-preview-toggle-active"),
						onClick: () => setPreview(!preview)
					}, preview ? "编辑" : "预览")
					: null,
				h("select", {
					className: "dsh-files-theme",
					value: theme,
					title: "主题 (应用于整个工作台)",
					onChange: (e) => {
						drawerState.theme = e.target.value;
						schedulePersist();
						for (const listener of drawerState.listeners) listener();
					}
				}, MONACO_THEMES.map((t) => h("option", { key: t.id, value: t.id }, t.label))),
				h("button", {
					className: "dsh-files-save",
					type: "button",
					disabled: !active || !active.dirty,
					title: "保存 (Ctrl+S)",
					onClick: () => active && saveFile(active.path)
				}, h(Primitives.IconCheckOutline16, { size: 14 }))
			)
		)
		)
	);
}

// ── Git panel: status list, diff, stage/unstage, commit ──

const GIT_STATUS_LABELS = {
	M: "M", A: "A", D: "D", R: "R", C: "C", U: "U", "?": "?", "!": "!"
};

function GitStatusLetter({ letter, staged }) {
	if (!letter || letter === " ") return null;
	return h("span", {
		className: clsx(
			"dsh-git-letter",
			letter === "?" && "dsh-git-letter-untracked",
			letter === "D" && "dsh-git-letter-deleted",
			staged ? "dsh-git-letter-staged" : "dsh-git-letter-unstaged"
		)
	}, GIT_STATUS_LABELS[letter] ?? letter);
}

function GitPanel({ sessionId, open = true, onOpenFile, onOpenDiff }) {
	const [state, setState] = useState(null);
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);
	const [commitBusy, setCommitBusy] = useState(false);
	const [branchMenu, setBranchMenu] = useState(false);
	const [branches, setBranches] = useState([]);
	const [newBranchName, setNewBranchName] = useState("");
	const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
	const [actionBusy, setActionBusy] = useState(null); // "pull" | "push" | "sync" | ...
	const [moreMenu, setMoreMenu] = useState(false); // header "…" dropdown
	const [commitMore, setCommitMore] = useState(false); // commit "…" dropdown

	// Click-outside closes the dropdowns (header "…", commit "…", branch).
	const gitRootRef = useRef(null);
	const menuOpen = moreMenu || commitMore || branchMenu;
	useEffect(() => {
		if (!menuOpen) return;
		const onDocClick = (event) => {
			if (gitRootRef.current?.contains(event.target)) return;
			if (moreMenu) setMoreMenu(false);
			if (commitMore) setCommitMore(false);
			if (branchMenu) setBranchMenu(false);
		};
		document.addEventListener("click", onDocClick);
		return () => document.removeEventListener("click", onDocClick);
	}, [menuOpen, moreMenu, commitMore, branchMenu]);

	// History pane height: persisted, drag-resizable.
	const [historyH, setHistoryH] = useState(drawerState.historyHeight);
	const historyResizeRef = useRef(null);
	const historyResizeHandlersRef = useRef(null);
	if (historyResizeHandlersRef.current === null) {
		historyResizeHandlersRef.current = {
			onMove: (event) => {
				const drag = historyResizeRef.current;
				if (!drag) return;
				const next = clampHistoryHeight(drag.startH + (drag.startY - event.clientY));
				drawerState.historyHeight = next;
				setHistoryH(next);
				schedulePersist();
			},
			onUp: () => {
				historyResizeRef.current = null;
				document.body.style.cursor = "";
				document.body.style.userSelect = "";
				window.removeEventListener("pointermove", historyResizeHandlersRef.current.onMove);
				window.removeEventListener("pointerup", historyResizeHandlersRef.current.onUp);
			}
		};
	}
	const historyResizeStart = (event) => {
		event.preventDefault();
		historyResizeRef.current = { startY: event.clientY, startH: historyH };
		document.body.style.cursor = "row-resize";
		document.body.style.userSelect = "none";
		window.addEventListener("pointermove", historyResizeHandlersRef.current.onMove);
		window.addEventListener("pointerup", historyResizeHandlersRef.current.onUp);
	};
	useEffect(() => () => {
		// Unmount cleanup: restore cursor even if a drag was interrupted.
		historyResizeRef.current = null;
		document.body.style.cursor = "";
		document.body.style.userSelect = "";
		window.removeEventListener("pointermove", historyResizeHandlersRef.current.onMove);
		window.removeEventListener("pointerup", historyResizeHandlersRef.current.onUp);
	}, []);

	// Persisted per-session panel UI: survives activity-bar switches, drawer
	// close/reopen, workspace switches and page reloads (panelState + snapshot).
	const gitUiRef = useRef(panelEntryFor(sessionId).git);
	// Latest sessionId for async guards (stale git results after a switch).
	const sidRef = useRef(sessionId);
	sidRef.current = sessionId;
	const [commitMsg, setCommitMsgState] = useState(gitUiRef.current.commitMsg);
	const [logExpanded, setLogExpandedState] = useState(gitUiRef.current.logExpanded); // hash -> true
	const [logFiles, setLogFilesState] = useState(gitUiRef.current.logFiles); // hash -> [{status, path, oldPath}]
	const [collapsed, setCollapsedState] = useState(gitUiRef.current.collapsed); // group name -> true
	const [showLog, setShowLogState] = useState(gitUiRef.current.showLog);
	const [commits, setCommitsState] = useState(gitUiRef.current.commits);
	useEffect(() => {
		const git = panelEntryFor(sessionId).git;
		gitUiRef.current = git;
		setCommitMsgState(git.commitMsg);
		setLogExpandedState(git.logExpanded);
		setLogFilesState(git.logFiles);
		setCollapsedState(git.collapsed);
		setShowLogState(git.showLog);
		setCommitsState(git.commits);
	}, [sessionId]);
	const setCommitMsg = (value) => {
		gitUiRef.current.commitMsg = typeof value === "function" ? value(gitUiRef.current.commitMsg) : value;
		setCommitMsgState(gitUiRef.current.commitMsg);
		schedulePersist();
	};
	const setLogExpanded = (updater) => {
		gitUiRef.current.logExpanded = typeof updater === "function" ? updater(gitUiRef.current.logExpanded) : updater;
		setLogExpandedState(gitUiRef.current.logExpanded);
		schedulePersist();
	};
	const setLogFiles = (updater) => {
		gitUiRef.current.logFiles = typeof updater === "function" ? updater(gitUiRef.current.logFiles) : updater;
		setLogFilesState(gitUiRef.current.logFiles);
		schedulePersist();
	};
	const setCollapsed = (updater) => {
		gitUiRef.current.collapsed = typeof updater === "function" ? updater(gitUiRef.current.collapsed) : updater;
		setCollapsedState(gitUiRef.current.collapsed);
		schedulePersist();
	};
	const setShowLog = (value) => {
		gitUiRef.current.showLog = typeof value === "function" ? value(gitUiRef.current.showLog) : value;
		setShowLogState(gitUiRef.current.showLog);
		schedulePersist();
	};
	const setCommits = (value) => {
		gitUiRef.current.commits = typeof value === "function" ? value(gitUiRef.current.commits) : value;
		setCommitsState(gitUiRef.current.commits);
		schedulePersist();
	};

	const refresh = useCallback(async () => {
		setBusy(true);
		try {
			const result = await gitStatus(sessionId);
			setState(result);
			setError(null);
			const count = (result.statuses ?? []).length;
			if (drawerState.gitCount !== count) {
				drawerState.gitCount = count;
				for (const listener of drawerState.listeners) listener();
			}
		} catch (e) {
			setError(e.message);
		} finally {
			setBusy(false);
		}
	}, [sessionId]);

	useEffect(() => { refresh(); }, [refresh]);

	// Poll: external changes (another tool, the OS) never reach the panel
	// otherwise. Cheap porcelain call every 15s; paused while the drawer is
	// hidden (the component stays mounted for the terminal).
	useEffect(() => {
		if (!open) return;
		const timer = window.setInterval(() => refresh(), 15000);
		return () => window.clearInterval(timer);
	}, [refresh, open]);

	// Refresh on save events broadcast by the drawer.
	useEffect(() => subscribeDrawer(() => { if (drawerState.gitDirty) { drawerState.gitDirty = false; refresh(); } }), [refresh]);
	const expandCommit = async (hash) => {
		const expanded = logExpanded[hash] === true;
		setLogExpanded((s) => ({ ...s, [hash]: !expanded }));
		if (!expanded && !logFiles[hash]) {
			const sid = sessionId; // capture: the user may switch sessions mid-fetch
			try {
				const files = await gitLogFiles(hash, sid);
				if (sidRef.current !== sid) return; // stale result: drop it
				setLogFiles((s) => ({ ...s, [hash]: files }));
			} catch (e) {
				if (sidRef.current === sid) setError(e.message);
			}
		}
	};

	const stageToggle = async (entry) => {
		const isStaged = entry.index !== " " && entry.index !== "?";
		try {
			if (isStaged) await gitUnstage(entry.path, sessionId);
			else await gitStage(entry.path, sessionId);
			await refresh();
		} catch (e) {
			setError(e.message);
		}
	};

	const discardFile = async (entry) => {
		try {
			await gitDiscard(entry.path, sessionId);
			drawerState.gitDirty = true;
			for (const listener of drawerState.listeners) listener();
			await refresh();
		} catch (e) {
			setError(`丢弃失败: ${e.message}`);
		}
	};

	const doAction = async (kind, fn) => {
		setActionBusy(kind);
		setError(null);
		try {
			await fn();
			await refresh();
		} catch (e) {
			setError(`${kind} 失败: ${e.message}`);
		} finally {
			setActionBusy(null);
		}
	};

	const doCommit = async (mode) => {
		// mode: false = commit only, "push" = commit & push, "sync" = commit & sync
		if (commitMsg.trim().length === 0) return;
		setCommitBusy(true);
		try {
			if (mode === "push") await gitCommitPush(commitMsg, sessionId);
			else if (mode === "sync") await gitCommitSync(commitMsg, sessionId);
			else await gitCommit(commitMsg, sessionId);
			setCommitMsg("");
			setCommitMore(false);
			await refresh();
		} catch (e) {
			setError(e.message);
		} finally {
			setCommitBusy(false);
		}
	};

	const openBranchMenu = async () => {
		setBranchMenu((v) => !v);
		if (!branchMenu) {
			try {
				setBranches(await gitBranches(sessionId));
			} catch (e) {
				setError(e.message);
			}
		}
	};

	const switchBranch = async (name) => {
		try {
			await gitCheckout(name, sessionId);
			setBranchMenu(false);
			await refresh();
		} catch (e) {
			setError(e.message);
		}
	};

	const createBranch = async () => {
		if (newBranchName.trim().length === 0) return;
		try {
			await gitBranchCreate(newBranchName.trim(), sessionId);
			setNewBranchName("");
			setBranchMenu(false);
			await refresh();
		} catch (e) {
			setError(e.message);
		}
	};

	const toggleLog = async () => {
		const next = !showLog;
		setShowLog(next);
		if (next) {
			const sid = sessionId; // capture: session may switch mid-fetch
			try {
				const commits = await gitLog(sid);
				if (sidRef.current !== sid) return; // stale result: drop it
				setCommits(commits);
			} catch (e) {
				if (sidRef.current === sid) setError(e.message);
			}
		} else {
			setLogExpanded({});
			setLogFiles({});
			setDiffCommit(null);
		}
	};

	if (error && !state) return h("div", { className: "dsh-git" }, h("div", { className: "dsh-files-error" }, `Git 错误: ${error}`));

	if (state?.notRepo) {
		return h("div", { className: "dsh-git" },
			h("div", { className: "dsh-files-empty" }, "当前工作区不是 Git 仓库"),
			h("button", { type: "button", className: "dsh-git-refresh", onClick: refresh }, "刷新")
		);
	}

	const stagedEntries = (state?.statuses ?? []).filter((e) => e.index !== " " && e.index !== "?");
	const unstagedEntries = (state?.statuses ?? []).filter((e) => e.index === " " || e.index === "?" || e.index === "U");
	const conflictEntries = (state?.statuses ?? []).filter((e) => e.index === "U" || e.worktree === "U" || e.index === "D" && e.worktree === "U" || e.index === "U" && e.worktree === "D" || e.index === "A" && e.worktree === "A" || e.index === "D" && e.worktree === "D");
	const hasConflicts = conflictEntries.length > 0;
	const isConflicted = (entry) => entry.index === "U" || entry.worktree === "U" || entry.index === "A" && entry.worktree === "A" || entry.index === "D" && entry.worktree === "D";

	const ahead = state?.ahead ?? 0;
	const behind = state?.behind ?? 0;

	// VSCode SCM resource row: status letter left, hover-only actions right.
	// Clicking a row opens the right-side Monaco diff view (staged: HEAD vs
	// index, unstaged: index vs worktree), exactly like VSCode's SCM.
	const renderGitEntry = (entry, staged) => {
		const letter = staged ? entry.index : (entry.worktree !== " " ? entry.worktree : entry.index);
		const conflict = isConflicted(entry);
		const actions = [];
		const openDiff = () => onOpenDiff?.({
			path: entry.path,
			revA: staged ? "HEAD" : ":0",
			revB: staged ? ":0" : "worktree",
			label: staged ? "已暂存" : "未暂存"
		});
		if (staged) {
			actions.push(h("button", {
				key: "toggle",
				type: "button",
				className: "dsh-git-entry-action",
				title: "取消暂存",
				onClick: (e) => { e.stopPropagation(); stageToggle(entry); }
			}, "−"));
		} else {
			actions.push(h("button", {
				key: "toggle",
				type: "button",
				className: "dsh-git-entry-action",
				title: entry.index !== " " && entry.index !== "?" ? "取消暂存" : "暂存更改",
				onClick: (e) => { e.stopPropagation(); stageToggle(entry); }
			}, entry.index !== " " && entry.index !== "?" ? "−" : "+"));
			actions.push(h("button", {
				key: "discard",
				type: "button",
				className: "dsh-git-entry-discard",
				title: "放弃更改",
				onClick: (e) => { e.stopPropagation(); discardFile(entry); }
			}, "✕"));
		}
		return h("div", {
			key: entry.path,
			className: clsx("dsh-git-entry", conflict && "dsh-git-entry-conflict"),
			onClick: openDiff
		},
			h(GitStatusLetter, { letter, staged }),
			h("span", { className: "dsh-git-entry-path" }, entry.path),
			conflict ? h("span", { className: "dsh-git-conflict-mark" }, "冲突") : null,
			h("span", { className: "dsh-git-entry-actions" }, ...actions)
		);
	};

	// VSCode SCM group: chevron + title + count badge + hover group action.
	const renderGroup = (title, count, entries, staged, headAction) => {
		const isCollapsed = collapsed[title] === true;
		return h("div", { key: title, className: "dsh-git-group" },
			h("div", { className: "dsh-git-group-head" },
				h("button", {
					type: "button",
					className: "dsh-git-group-chevron",
					title: isCollapsed ? "展开" : "折叠",
					onClick: () => setCollapsed((c) => ({ ...c, [title]: !isCollapsed }))
				},
					h(Primitives.IconTriangleRightFill14, {
						size: 10,
						className: clsx("dsh-files-caret-icon", !isCollapsed && "dsh-files-caret-icon-open")
					})
				),
				h("span", { className: "dsh-git-group-title-text" }, title),
				count > 0 ? h("span", { className: "dsh-git-group-count" }, String(count)) : null,
				h("span", { className: "dsh-git-group-head-actions" }, headAction)
			),
			isCollapsed ? null : entries.map((e) => renderGitEntry(e, staged))
		);
	};

	return h("div", { className: "dsh-git", ref: gitRootRef },
		// ── Header: branch + sync counts + more actions (VSCode SCM) ──
		h("div", { className: "dsh-git-header" },
			h("button", {
				type: "button",
				className: "dsh-git-branch-btn",
				title: "切换分支…",
				onClick: openBranchMenu
			},
				h(Primitives.IconBranchOutline16, { size: 13 }),
				h("span", { className: "dsh-git-branch" }, state?.branch ?? "(detached)")
			),
			behind > 0
				? h("button", {
					type: "button",
					className: "dsh-git-sync-btn",
					title: `拉取 ${behind} 个提交`,
					onClick: () => { setMoreMenu(false); doAction("拉取", () => gitPull(sessionId)); },
					disabled: actionBusy !== null
				},
					h("span", { className: "dsh-git-sync-arrow" }, "⬇"),
					h("span", null, String(behind))
				)
				: null,
			ahead > 0
				? h("button", {
					type: "button",
					className: "dsh-git-sync-btn",
					title: `推送 ${ahead} 个提交`,
					onClick: () => { setMoreMenu(false); doAction("推送", () => gitPush(sessionId)); },
					disabled: actionBusy !== null
				},
					h("span", { className: "dsh-git-sync-arrow" }, "⬆"),
					h("span", null, String(ahead))
				)
				: null,
			h("span", { className: "dsh-git-header-spacer" }),
			h("button", {
				type: "button",
				className: clsx("dsh-git-more-btn", moreMenu && "dsh-git-more-btn-open"),
				title: "更多操作…",
				onClick: () => setMoreMenu((v) => !v)
			}, h(Primitives.IconEllipsisOutline16, { size: 13 }))
		),
		moreMenu
			? h("div", { className: "dsh-git-more-menu" },
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					disabled: busy || stagedEntries.length + unstagedEntries.length === 0,
					onClick: () => { setMoreMenu(false); doAction("暂存全部", () => gitStageAll(sessionId)); }
				}, "全部暂存"),
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					disabled: busy || unstagedEntries.length === 0,
					onClick: () => {
						if (!confirmDiscardAll) { setConfirmDiscardAll(true); return; }
						setConfirmDiscardAll(false);
						setMoreMenu(false);
						doAction("放弃全部", () => gitDiscardAll(sessionId));
					}
				}, confirmDiscardAll ? "确认放弃全部更改?" : "全部放弃更改…"),
				h("div", { className: "dsh-git-menu-divider" }),
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					disabled: actionBusy !== null,
					onClick: () => { setMoreMenu(false); doAction("拉取", () => gitPull(sessionId)); }
				}, actionBusy === "拉取" ? "拉取中…" : "拉取"),
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					disabled: actionBusy !== null,
					onClick: () => { setMoreMenu(false); doAction("推送", () => gitPush(sessionId)); }
				}, actionBusy === "推送" ? "推送中…" : "推送"),
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					disabled: actionBusy !== null,
					onClick: () => { setMoreMenu(false); doAction("同步", () => gitSync(sessionId)); }
				}, actionBusy === "同步" ? "同步中…" : "同步"),
				h("div", { className: "dsh-git-menu-divider" }),
				h("button", {
					type: "button",
					className: "dsh-git-more-item",
					onClick: () => { setMoreMenu(false); toggleLog(); }
				}, showLog ? "隐藏提交历史" : "提交历史")
			)
			: null,
		error
			? h("div", { className: "dsh-git-error", role: "alert" }, error)
			: null,
		branchMenu
			? h("div", { className: "dsh-git-branch-menu" },
				h("div", { className: "dsh-git-branch-menu-title" }, "分支"),
				h("div", { className: "dsh-git-branch-list" },
					branches.map((b) => h("div", {
						key: b.name,
						className: clsx("dsh-git-branch-item", b.current && "dsh-git-branch-item-current"),
						onClick: () => switchBranch(b.name)
					},
						h("span", { className: "dsh-git-branch-item-mark" }, b.current ? "✓" : ""),
						h("span", { className: "dsh-git-branch-item-name" }, b.name)
					))
				),
				h("div", { className: "dsh-git-branch-create" },
					h("input", {
						className: "dsh-git-commit-input",
						placeholder: "新建分支名称…",
						value: newBranchName,
						onChange: (e) => setNewBranchName(e.target.value),
						onKeyDown: (e) => { if (e.key === "Enter") createBranch(); }
					}),
					h("button", {
						type: "button",
						className: "dsh-git-commit-btn",
						disabled: newBranchName.trim().length === 0,
						onClick: createBranch
					}, "新建")
				)
			)
			: null,
		hasConflicts
			? h("div", { className: "dsh-git-conflict-banner" }, `${conflictEntries.length} 个文件存在合并冲突`)
			: null,
		// ── Commit: multi-line message on top, Commit button below (VSCode) ──
		h("div", { className: "dsh-git-commit-wrap" },
			commitMore
				? h("div", { className: "dsh-git-commit-menu" },
					h("button", {
						type: "button",
						className: "dsh-git-more-item",
						disabled: commitMsg.trim().length === 0 || commitBusy,
						onClick: () => doCommit("push")
					}, "提交并推送"),
					h("button", {
						type: "button",
						className: "dsh-git-more-item",
						disabled: commitMsg.trim().length === 0 || commitBusy,
						onClick: () => doCommit("sync")
					}, "提交并同步")
				)
				: null,
			h("div", { className: "dsh-git-commit" },
				h("textarea", {
					className: "dsh-git-commit-input",
					placeholder: "提交信息… (Ctrl+Enter 提交)",
					rows: 2,
					value: commitMsg,
					onChange: (e) => setCommitMsg(e.target.value),
					onKeyDown: (e) => {
						if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !commitBusy) doCommit(false);
					}
				}),
				h("div", { className: "dsh-git-commit-row" },
					h("button", {
						type: "button",
						className: "dsh-git-commit-btn",
						disabled: commitMsg.trim().length === 0 || commitBusy,
						onClick: () => doCommit(false)
					}, commitBusy ? "提交中…" : "Commit"),
					h("button", {
						type: "button",
						className: clsx("dsh-git-more-btn", commitMore && "dsh-git-more-btn-open"),
						title: "更多提交操作…",
						onClick: () => setCommitMore((v) => !v)
					}, h(Primitives.IconEllipsisOutline16, { size: 13 }))
				)
			)
		),
		// ── Change groups: staged above changes, count badges, hover group actions ──
		h("div", { className: "dsh-git-groups" },
			stagedEntries.length === 0 && unstagedEntries.length === 0
				? h("div", { className: "dsh-git-empty-state" }, "当前没有更改")
				: null,
			stagedEntries.length > 0
				? renderGroup("暂存的更改", stagedEntries.length, stagedEntries, true,
					h("button", {
						type: "button",
						className: "dsh-git-group-head-action",
						title: "取消暂存全部更改",
						onClick: (e) => { e.stopPropagation(); doAction("取消暂存全部", () => gitUnstageAll(sessionId)); },
						disabled: busy
					}, "−")
				)
				: null,
			unstagedEntries.length > 0
				? renderGroup("更改", unstagedEntries.length, unstagedEntries, false,
					h("button", {
						type: "button",
						className: "dsh-git-group-head-action",
						title: "暂存所有更改",
						onClick: (e) => { e.stopPropagation(); doAction("暂存全部", () => gitStageAll(sessionId)); },
						disabled: busy
					}, "+")
				)
				: null
		),
		// ── History: collapsible lower pane (VSCode-style), drag to resize ──
		h("div", { className: "dsh-git-history" },
			showLog
				? h("div", {
					className: "dsh-git-history-resizer",
					title: "拖拽调整历史区域高度",
					onPointerDown: historyResizeStart
				})
				: null,
			h("div", {
				className: "dsh-git-history-head",
				title: showLog ? "折叠提交历史" : "展开提交历史",
				onClick: toggleLog
			},
				h("button", {
					type: "button",
					className: "dsh-git-group-chevron",
					title: showLog ? "折叠" : "展开",
					onClick: (e) => { e.stopPropagation(); toggleLog(); }
				},
					h(Primitives.IconTriangleRightFill14, {
						size: 10,
						className: clsx("dsh-files-caret-icon", showLog && "dsh-files-caret-icon-open")
					})
				),
				h("span", { className: "dsh-git-history-title" }, "提交历史"),
				commits.length > 0 ? h("span", { className: "dsh-git-group-count" }, String(commits.length)) : null
			),
			showLog
				? h("div", { className: "dsh-git-log", style: { height: `${historyH}px` } },
					commits.length === 0
						? h("div", { className: "dsh-git-log-loading" }, "加载提交历史…")
						: commits.map((c) => {
							const expanded = logExpanded[c.hash] === true;
							const files = logFiles[c.hash];
							return h("div", { key: c.hash, className: "dsh-git-log-commit" },
								h("div", { className: "dsh-git-log-item", onClick: () => expandCommit(c.hash) },
									h("button", {
										type: "button",
										className: "dsh-git-group-chevron",
										title: expanded ? "折叠" : "展开",
										onClick: (e) => { e.stopPropagation(); expandCommit(c.hash); }
									},
										h(Primitives.IconTriangleRightFill14, {
											size: 10,
											className: clsx("dsh-files-caret-icon", expanded && "dsh-files-caret-icon-open")
										})
									),
									h("span", { className: "dsh-git-log-hash" }, c.hash.slice(0, 7)),
									h("span", { className: "dsh-git-log-subject" }, c.subject)
								),
								expanded
									? h("div", { className: "dsh-git-log-files" },
										!files
											? h("div", { className: "dsh-git-log-loading" }, "加载变更文件…")
											: files.length === 0
												? h("div", { className: "dsh-git-log-loading" }, "无文件变更")
												: files.map((f) => h("div", {
													key: f.path,
													className: "dsh-git-entry",
													onClick: () => onOpenDiff?.({
														path: f.path,
														revA: `${c.hash}^`,
														revB: c.hash,
														label: `提交 ${c.hash.slice(0, 7)}`
													})
												},
													h(GitStatusLetter, { letter: f.status, staged: true }),
													h("span", { className: "dsh-git-entry-path" }, f.oldPath ? `${f.oldPath} → ${f.path}` : f.path),
													h("span", { className: "dsh-git-entry-actions" },
														h("button", {
															type: "button",
															className: "dsh-git-entry-action",
															title: "查看 diff",
															onClick: (e) => { e.stopPropagation(); onOpenDiff?.({
																path: f.path,
																revA: `${c.hash}^`,
																revB: c.hash,
																label: `提交 ${c.hash.slice(0, 7)}`
															}); }
														}, h(Primitives.IconCodeOutline16, { size: 13 })),
														typeof onOpenFile === "function"
															? h("button", {
																type: "button",
																className: "dsh-git-entry-action",
																title: "打开文件",
																onClick: (e) => { e.stopPropagation(); onOpenFile(f.path); }
															}, h(Primitives.IconRightUpOutline16, { size: 13 }))
															: null
													)
												))
									)
									: null
							);
						})
				)
				: null
		)
	);
}

// ── Global find & replace (VSCode-style search-in-files) ──

const DEFAULT_EXCLUDES = "node_modules,dist,build,.git,bin,obj,.vs,.idea,*.min.js,*.min.css,*.map,*.lock,package-lock.json,pnpm-lock.yaml,yarn.lock";

/** Render one line with the matched span highlighted. */
function GrepHighlightedLine({ text, column, length }) {
	if (typeof column !== "number" || typeof length !== "number" || length <= 0) {
		return h("span", { className: "dsh-grep-hit-text" }, text);
	}
	const start = Math.max(0, column);
	const end = Math.min(text.length, column + length);
	return h("span", { className: "dsh-grep-hit-text" },
		h("span", null, text.slice(0, start)),
		h("mark", { className: "dsh-grep-mark" }, text.slice(start, end)),
		h("span", null, text.slice(end))
	);
}

function GrepPanel({ sessionId, onOpenFile }) {
	// Persisted per-session panel UI: survives activity-bar switches, drawer
	// close/reopen, workspace switches and page reloads (panelState + snapshot).
	const grepUiRef = useRef(panelEntryFor(sessionId).grep);
	const [query, setQueryState] = useState(grepUiRef.current.query);
	const [replaceText, setReplaceTextState] = useState(grepUiRef.current.replaceText);
	const [caseSensitive, setCaseSensitiveState] = useState(grepUiRef.current.caseSensitive);
	const [wholeWord, setWholeWordState] = useState(grepUiRef.current.wholeWord);
	const [useRegex, setUseRegexState] = useState(grepUiRef.current.useRegex);
	const [context, setContextState] = useState(grepUiRef.current.context);
	const [excludes, setExcludesState] = useState(grepUiRef.current.excludes);
	const [includes, setIncludesState] = useState(grepUiRef.current.includes);
	const [collapsed, setCollapsedState] = useState(grepUiRef.current.collapsed); // path -> true
	useEffect(() => {
		const grep = panelEntryFor(sessionId).grep;
		grepUiRef.current = grep;
		setQueryState(grep.query);
		setReplaceTextState(grep.replaceText);
		setCaseSensitiveState(grep.caseSensitive);
		setWholeWordState(grep.wholeWord);
		setUseRegexState(grep.useRegex);
		setContextState(grep.context);
		setExcludesState(grep.excludes);
		setIncludesState(grep.includes);
		setCollapsedState(grep.collapsed);
	}, [sessionId]);
	const persistGrep = (field, value) => {
		grepUiRef.current[field] = typeof value === "function" ? value(grepUiRef.current[field]) : value;
		schedulePersist();
		return grepUiRef.current[field];
	};
	const setQuery = (value) => { setQueryState(persistGrep("query", value)); };
	const setReplaceText = (value) => { setReplaceTextState(persistGrep("replaceText", value)); };
	const setCaseSensitive = (value) => { setCaseSensitiveState(persistGrep("caseSensitive", value)); };
	const setWholeWord = (value) => { setWholeWordState(persistGrep("wholeWord", value)); };
	const setUseRegex = (value) => { setUseRegexState(persistGrep("useRegex", value)); };
	const setContext = (value) => { setContextState(persistGrep("context", value)); };
	const setExcludes = (value) => { setExcludesState(persistGrep("excludes", value)); };
	const setIncludes = (value) => { setIncludesState(persistGrep("includes", value)); };
	const setCollapsed = (updater) => {
		grepUiRef.current.collapsed = typeof updater === "function" ? updater(grepUiRef.current.collapsed) : updater;
		setCollapsedState(grepUiRef.current.collapsed);
		schedulePersist();
	};
	const [files, setFiles] = useState([]); // [{ path, hits: [{line,column,length,text}], contextLines? }]
	const [truncated, setTruncated] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(null);
	const [replaceBusyPath, setReplaceBusyPath] = useState(null);
	const [confirmAll, setConfirmAll] = useState(false);
	const seqRef = useRef(0);
	const findInputRef = useRef(null);
	const replaceInputRef = useRef(null);

	// Consume the drawer-level focus request (Ctrl+Shift+F / Ctrl+Shift+H).
	useEffect(() => {
		if (!drawerState.grepFocus) return;
		const target = drawerState.grepFocus;
		drawerState.grepFocus = null;
		window.setTimeout(() => {
			if (target === "replace") replaceInputRef.current?.focus();
			else findInputRef.current?.focus();
		}, 0);
	}, []);

	const runSearch = useCallback(async (q, cs, ww, re, ctx, excl, incl) => {
		const seq = ++seqRef.current;
		const trimmed = q.trim();
		if (trimmed.length === 0) {
			setFiles([]);
			setTruncated(false);
			setBusy(false);
			return;
		}
		setBusy(true);
		try {
			// Grep lives under /monaco-fs (files domain), not /monaco-git.
			const params = new URLSearchParams({
				q: trimmed,
				case: cs ? "1" : "0",
				word: ww ? "1" : "0",
				re: re ? "1" : "0",
				context: String(ctx),
				exclude: excl,
				include: incl
			});
			const result = await fsFetch(`/grep?${params.toString()}`, sessionId);
			if (seqRef.current !== seq) return;
			setFiles(result.files ?? []);
			setTruncated(result.truncated ?? false);
			setError(null);
		} catch (e) {
			if (seqRef.current !== seq) return;
			setError(e.message);
			setFiles([]);
		} finally {
			if (seqRef.current === seq) setBusy(false);
		}
	}, [sessionId]);

	// Debounced search on query/options change.
	useEffect(() => {
		const timer = window.setTimeout(() => runSearch(query, caseSensitive, wholeWord, useRegex, context, excludes, includes), 250);
		return () => window.clearTimeout(timer);
	}, [query, caseSensitive, wholeWord, useRegex, context, excludes, includes, runSearch]);

	// Ctrl+Shift+F / Ctrl+Shift+H: focus this panel (registered at drawer level).

	const buildReplacer = () => {
		const trimmed = query.trim();
		if (trimmed.length === 0) return null;
		// "g" is required: replace() only visits every match with it (a
		// missing flag silently replaced just the first occurrence per file).
		const flags = caseSensitive ? "g" : "gi";
		if (useRegex) {
			return new RegExp(trimmed, flags);
		}
		if (wholeWord) {
			return new RegExp(`(^|[^\\w])(${trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})($|[^\\w])`, flags);
		}
		return null; // literal
	};

	const replaceInFile = async (file) => {
		const trimmed = query.trim();
		if (trimmed.length === 0) return;
		setReplaceBusyPath(file.path);
		setError(null);
		try {
			const { text } = await fsRead(file.path, sessionId);
			const re = buildReplacer();
			let replaced;
			if (re) {
				replaced = text.replace(re, (match, ...rest) => {
					// wholeWord wrapper captures (pre, mid, post)
					if (wholeWord && rest.length >= 3 && typeof rest[0] === "string") {
						return `${rest[0]}${replaceText}${rest[2]}`;
					}
					return replaceText;
				});
			} else {
				const hay = caseSensitive ? text : text.toLowerCase();
				const needle = caseSensitive ? trimmed : trimmed.toLowerCase();
				let out = "";
				let i = 0;
				while (i < text.length) {
					const found = hay.indexOf(needle, i);
					if (found === -1) { out += text.slice(i); break; }
					out += text.slice(i, found) + replaceText;
					i = found + trimmed.length;
				}
				replaced = out;
			}
			await fsWrite(file.path, replaced, sessionId);
			// If the file is open in the editor, update its buffer in place so
			// the replacement is visible and the user's view stays consistent
			// (writing only to disk would silently diverge from the buffer).
			// BUT: never clobber UNSAVED edits — the replacement was computed
			// from the disk copy, so overwriting a dirty buffer would silently
			// discard the user's changes. Flag the disk change instead.
			const store = explorerState.bySession.get(sessionId ?? "");
			const openEntry = store?.openFiles.find((f) => f.path === file.path);
			if (store && openEntry) {
				if (openEntry.dirty) {
					store.openFiles = store.openFiles.map((f) => f.path === file.path ? { ...f, diskChanged: true } : f);
				} else {
					store.openFiles = store.openFiles.map((f) => f.path === file.path ? { ...f, text: replaced, savedText: replaced, dirty: false, diskChanged: false } : f);
				}
				drawerState.filesDirty = true;
				for (const listener of drawerState.listeners) listener();
			}
			drawerState.gitDirty = true;
			for (const listener of drawerState.listeners) listener();
			await runSearch(query, caseSensitive, wholeWord, useRegex, context, excludes, includes);
		} catch (e) {
			setError(`替换失败 ${file.path}: ${e.message}`);
		} finally {
			setReplaceBusyPath(null);
		}
	};

	const replaceAll = async () => {
		setConfirmAll(false);
		for (const file of files) {
			await replaceInFile(file);
		}
	};

	const totalHits = files.reduce((sum, f) => sum + f.hits.length, 0);
	const collapsedAll = files.length > 0 && files.every((f) => collapsed[f.path] === true);

	return h("div", { className: "dsh-grep" },
		h("div", { className: "dsh-grep-bar" },
			h("div", { className: "dsh-grep-row" },
				h("span", { className: "dsh-grep-prefix" }, "⌕"),
				h("input", {
					ref: findInputRef,
					className: "dsh-grep-input",
					placeholder: "查找",
					value: query,
					spellCheck: false,
					onChange: (e) => setQuery(e.target.value),
					onKeyDown: (e) => {
						if (e.key === "Enter") { e.preventDefault(); runSearch(query, caseSensitive, wholeWord, useRegex, context, excludes, includes); }
					}
				}),
				busy ? h("span", { className: "dsh-grep-busy" }, "…") : null,
				h("button", { type: "button", className: "dsh-grep-icon-btn", title: "刷新", onClick: () => runSearch(query, caseSensitive, wholeWord, useRegex, context, excludes, includes), disabled: busy },
					h(Primitives.IconRefreshOutline16, { size: 13 })),
				h("button", { type: "button", className: "dsh-grep-icon-btn", title: "清除", onClick: () => { setQuery(""); setFiles([]); } },
					h(Primitives.IconCloseOutline16, { size: 13 }))
			),
			replaceText.length > 0 || true
				? h("div", { className: "dsh-grep-row" },
					h("span", { className: "dsh-grep-prefix" }, "⇄"),
					h("input", {
						ref: replaceInputRef,
						className: "dsh-grep-input",
						placeholder: "替换",
						value: replaceText,
						spellCheck: false,
						onChange: (e) => setReplaceText(e.target.value)
					}),
					files.length > 0
						? confirmAll
							? h("span", { className: "dsh-grep-confirm" },
								h("span", null, `替换 ${files.length} 个文件?`),
								h("button", { type: "button", className: "dsh-grep-confirm-yes", onClick: replaceAll }, "替换"),
								h("button", { type: "button", className: "dsh-grep-confirm-no", onClick: () => setConfirmAll(false) }, "取消")
							)
							: h("button", {
								type: "button",
								className: "dsh-grep-replace-all",
								title: "替换所有文件中的全部匹配",
								onClick: () => setConfirmAll(true),
								disabled: busy || replaceText.length === 0
							}, "全部替换")
						: null
				)
				: null,
			h("div", { className: "dsh-grep-opts" },
				h("label", { className: "dsh-grep-opt", title: "区分大小写" },
					h("input", { type: "checkbox", checked: caseSensitive, onChange: (e) => setCaseSensitive(e.target.checked) }),
					"Aa"
				),
				h("label", { className: "dsh-grep-opt", title: "全字匹配" },
					h("input", { type: "checkbox", checked: wholeWord, onChange: (e) => setWholeWord(e.target.checked) }),
					"Ab"
				),
				h("label", { className: "dsh-grep-opt", title: "使用正则表达式" },
					h("input", { type: "checkbox", checked: useRegex, onChange: (e) => setUseRegex(e.target.checked) }),
					".*"
				),
				h("label", { className: "dsh-grep-opt", title: "上下文行数" },
					h("select", {
						className: "dsh-grep-context",
						value: String(context),
						onChange: (e) => setContext(Number(e.target.value))
					},
						[0, 1, 2, 3, 4, 5].map((n) => h("option", { key: n, value: String(n) }, n === 0 ? "无上下文" : `±${n} 行`))
					)
				),
				h("span", { className: "dsh-grep-count" }, `${files.length} 文件 · ${totalHits} 处`),
				files.length > 0
					? h("button", {
						type: "button",
						className: "dsh-grep-icon-btn",
						title: collapsedAll ? "展开全部" : "折叠全部",
						onClick: () => {
							const next = {};
							const collapse = Object.keys(collapsed).length < files.length;
							for (const f of files) next[f.path] = collapse;
							setCollapsed(next);
						}
					}, collapsedAll ? "▸" : "▾")
					: null
			),
			h("div", { className: "dsh-grep-excludes" },
				h("span", { className: "dsh-grep-excludes-label" }, "包含"),
				h("input", {
					className: "dsh-grep-excludes-input",
					placeholder: "逗号分隔的 glob，如 src/**/*.ts",
					value: includes,
					spellCheck: false,
					onChange: (e) => setIncludes(e.target.value)
				})
			),
			h("div", { className: "dsh-grep-excludes" },
				h("span", { className: "dsh-grep-excludes-label" }, "排除"),
				h("input", {
					className: "dsh-grep-excludes-input",
					placeholder: "逗号分隔的 glob，如 *.min.js",
					value: excludes,
					spellCheck: false,
					onChange: (e) => setExcludes(e.target.value)
				})
			)
		),
		error ? h("div", { className: "dsh-files-error" }, error) : null,
		h("div", { className: "dsh-grep-results" },
			query.trim().length === 0
				? h("div", { className: "dsh-grep-empty" }, "输入内容开始全局查找")
				: !busy && files.length === 0
					? h("div", { className: "dsh-grep-empty" }, "无匹配")
					: files.map((file) => {
						const isCollapsed = collapsed[file.path] === true;
						return h("div", { key: file.path, className: "dsh-grep-file" },
							h("div", { className: "dsh-grep-file-head", onClick: () => setCollapsed((c) => ({ ...c, [file.path]: !isCollapsed })) },
								h("span", { className: "dsh-grep-file-chevron" }, isCollapsed ? "▸" : "▾"),
								h("span", { className: "dsh-grep-file-badge" }, fileBadgeFor(file.path).text),
								h("span", { className: "dsh-grep-file-path" }, file.path),
								h("span", { className: "dsh-grep-file-count" }, `${file.hits.length}`),
								replaceText.length > 0
									? h("button", {
										type: "button",
										className: "dsh-grep-replace-file",
										disabled: replaceBusyPath === file.path,
										onClick: (e) => { e.stopPropagation(); replaceInFile(file); }
									}, replaceBusyPath === file.path ? "…" : "替换")
									: null,
								h("button", {
									type: "button",
									className: "dsh-grep-icon-btn",
									title: "从结果中排除此文件",
									onClick: (e) => {
										e.stopPropagation();
										const rel = file.path.replace(/\\/g, "/").split("/").slice(-2).join("/");
										setExcludes((cur) => (cur + "," + rel).replace(/^,+/, ""));
									}
								}, "×")
							),
							!isCollapsed
								? h("div", { className: "dsh-grep-hits" },
									(file.contextLines ?? []).map((cl) => (
										cl.hit
											? null
											: h("div", { key: `c${cl.line}`, className: "dsh-grep-hit dsh-grep-hit-context" },
												h("span", { className: "dsh-grep-hit-line" }, cl.line),
												h("span", { className: "dsh-grep-hit-text" }, cl.text)
											)
									)),
									file.hits.map((hit, i) => h("div", {
										key: `${hit.line}-${hit.column}-${i}`,
										className: "dsh-grep-hit",
										onClick: () => onOpenFile(file.path, hit.line)
									},
										h("span", { className: "dsh-grep-hit-line" }, hit.line),
										h(GrepHighlightedLine, { text: hit.text, column: hit.column, length: hit.length }),
										replaceText.length > 0
											? h("button", {
												type: "button",
												className: "dsh-grep-hit-replace",
												title: "替换此匹配",
												onClick: (e) => { e.stopPropagation(); replaceInFile(file); }
											}, "替换")
											: null
									))
								)
								: null
						);
					}),
			truncated ? h("div", { className: "dsh-grep-truncated" }, "结果过多，已截断") : null
		)
	);
}

// ── Terminal: xterm.js instances with tabs and vertical (side-by-side) splits ──

let termIdSeq = 0;
let tabIdSeq = 0;

/**
 * Live terminals survive component remounts (drawer close/reopen, workspace
 * switches): the xterm instance + its pty WebSocket live here at module
 * level. A remounted XtermTerm re-attaches the existing DOM instead of
 * creating a fresh pty. Entries are only removed by explicit close actions.
 */
const termRegistry = /* @__PURE__ */ new Map(); // paneId -> { term, ws, fit }

/** UI shape of the terminal panel, also module-level so remounts restore tabs. */
const terminalState = { tabs: [], activeTab: null, open: false, everOpened: false };

/** Explicitly kill a terminal pane (tab close / pane close). */
function destroyTerminalPane(paneId) {
	const entry = termRegistry.get(paneId);
	if (!entry) return;
	termRegistry.delete(paneId);
	try { entry.ws?.close(); } catch { /* noop */ }
	try { entry.term?.dispose(); } catch { /* noop */ }
}

function termWsUrl(sessionId) {
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	return `${proto}//${location.host}/monaco-term?sessionId=${encodeURIComponent(sessionId ?? "")}`;
}

/** One xterm terminal wired to one host pty over WebSocket. */
function XtermTerm({ paneId, sessionId, onTitle }) {
	console.log("[dsh-workbench] XtermTerm mounted, paneId:", paneId, "sessionId:", sessionId);
	const hostRef = useRef(null);
	const termRef = useRef(null);
	const wsRef = useRef(null);

	useEffect(() => {
		let disposed = false;
		let disposedFont = null;
		let term = null;
		let fit = null;
		let ws = null;
		let ro = null;

		// Re-attach path: this pane already has a live terminal (drawer
		// close/reopen, workspace switch, any remount). Move the xterm DOM
		// into the fresh host and reuse the pty WebSocket — nothing resets.
		const existing = paneId ? termRegistry.get(paneId) : void 0;
		if (existing && existing.term && existing.ws && existing.ws.readyState === WebSocket.OPEN) {
			term = existing.term;
			ws = existing.ws;
			fit = existing.fit;
			hostRef.current?.appendChild(term.element);
			termRef.current = term;
			wsRef.current = ws;
			// Debounced resize: trailing 80ms, only when cols/rows actually
			// change (dragging the drawer fires ResizeObserver per frame).
			const scheduleResize = (() => {
				let timer = null;
				let last = "";
				return () => {
					if (timer !== null) return;
					timer = setTimeout(() => {
						timer = null;
						if (!term || !ws || ws.readyState !== WebSocket.OPEN) return;
						try {
							fit.fit();
							const sig = `${term.cols}x${term.rows}`;
							if (sig !== last) {
								last = sig;
								ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
							}
						} catch { /* noop */ }
					}, 80);
				};
			})();
			ro = new ResizeObserver(scheduleResize);
			ro.observe(hostRef.current);
			window.setTimeout(scheduleResize, 100);
			let lastFocusSeq = drawerState.termFocusSeq;
			disposedFont = subscribeDrawer(() => {
				const font = TERM_FONTS.find((f) => f.id === drawerState.termFont) ?? TERM_FONTS[0];
				try { term.setOption("fontFamily", font.family); } catch { /* noop */ }
				// Ctrl+` activation: focus this terminal when requested.
				if (drawerState.termFocusSeq !== lastFocusSeq) {
					lastFocusSeq = drawerState.termFocusSeq;
					try { term.focus(); } catch { /* noop */ }
				}
			});
			console.log("[dsh-workbench] re-attached existing terminal for pane:", paneId);
			return () => {
				disposed = true;
				disposedFont?.();
				ro?.disconnect();
				// Detach, never destroy: the pty keeps running until closed.
				try { term.element.parentElement?.removeChild(term.element); } catch { /* noop */ }
			};
		}

		// Create path: brand-new pane. The pty is bound to the session that
		// spawned it and must survive session switches (VSCode keeps terminals
		// across worktrees).
		loadXterm().then((Terminal) => {
			console.log("[dsh-workbench] xterm loaded, Terminal:", typeof Terminal, "FitAddon:", typeof window.FitAddon);
			if (disposed || !hostRef.current) return;
			const currentFont = TERM_FONTS.find((f) => f.id === drawerState.termFont) ?? TERM_FONTS[0];
			term = new Terminal({
				fontSize: 13,
				fontFamily: currentFont.family,
				theme: { background: "#1e1e1e", foreground: "#d4d4d4" },
				cursorBlink: true,
				scrollback: 5000
			});
			// addon-fit's UMD export shape varies by build:
			//   object:  window.FitAddon = { FitAddon: class }   (this build)
			//   factory: window.FitAddon = () => ({ FitAddon: class })
			//   class:   window.FitAddon = class
			let FitAddonCtor = window.FitAddon;
			if (typeof FitAddonCtor === "function" && FitAddonCtor.FitAddon === void 0) {
				const produced = FitAddonCtor();
				if (produced && produced.FitAddon !== void 0) FitAddonCtor = produced.FitAddon;
			} else if (FitAddonCtor && FitAddonCtor.FitAddon !== void 0) {
				FitAddonCtor = FitAddonCtor.FitAddon;
			}
			console.log("[dsh-workbench] FitAddon ctor:", typeof FitAddonCtor);
			if (typeof FitAddonCtor === "function") {
				fit = new FitAddonCtor();
				term.loadAddon(fit);
			} else {
				// FitAddon missing: terminal still works, just without auto-fit.
				fit = null;
			}
			// WebGL renderer: enables font ligatures; silently falls back to
			// the canvas renderer when WebGL is unavailable or fails.
			try {
				let WebglCtor = window.WebglAddon;
				if (typeof WebglCtor === "function" && WebglCtor.WebglAddon !== void 0) {
					// factory form
					const produced = WebglCtor();
					if (produced && produced.WebglAddon !== void 0) WebglCtor = produced.WebglAddon;
				} else if (WebglCtor && WebglCtor.WebglAddon !== void 0) {
					WebglCtor = WebglCtor.WebglAddon;
				}
				if (typeof WebglCtor === "function") {
					const webgl = new WebglCtor();
					term.loadAddon(webgl);
					console.log("[dsh-workbench] WebGL renderer active (ligatures on)");
				}
			} catch (error) {
				console.warn("[dsh-workbench] WebGL renderer unavailable, using canvas:", error.message);
			}
			term.open(hostRef.current);
			try { fit.fit(); } catch { /* noop */ }
			termRef.current = term;
			if (typeof onTitle === "function") onTitle(term);
			ws = new WebSocket(termWsUrl(sessionId));
			wsRef.current = ws;
			ws.onopen = () => console.log("[dsh-workbench] term ws open");
			ws.onerror = (e) => console.warn("[dsh-workbench] term ws error");
			ws.onclose = () => {
				console.warn("[dsh-workbench] term ws closed");
				// The pty is gone: drop the registry entry so a later remount
				// creates a fresh terminal instead of re-attaching a dead one,
				// and dispose the orphaned xterm instance (leak prevention).
				if (paneId && termRegistry.get(paneId)?.ws === ws) {
					termRegistry.delete(paneId);
				}
				try { term?.dispose(); } catch { /* noop */ }
			};
			ws.onmessage = (event) => {
				let message;
				try { message = JSON.parse(event.data); } catch { return; }
				if (message.type === "output") term.write(message.data);
				else if (message.type === "exit") {
					term.write(`\r\n[进程已退出，代码 ${message.code}]\r\n`);
				}
			};
			term.onData((data) => {
				if (ws && ws.readyState === WebSocket.OPEN) {
					ws.send(JSON.stringify({ type: "input", data }));
				}
			});
			// Debounced resize (see attach path): trailing 80ms, only when
			// cols/rows change. Also re-send once the socket is open — the
			// initial fit may have happened before the handshake completed.
			const scheduleResize = (() => {
				let timer = null;
				let last = "";
				return () => {
					if (timer !== null) return;
					timer = setTimeout(() => {
						timer = null;
						if (!term || !ws || ws.readyState !== WebSocket.OPEN) return;
						try {
							fit.fit();
							const sig = `${term.cols}x${term.rows}`;
							if (sig !== last) {
								last = sig;
								ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
							}
						} catch { /* noop */ }
					}, 80);
				};
			})();
			ro = new ResizeObserver(scheduleResize);
			ro.observe(hostRef.current);
			window.setTimeout(scheduleResize, 100);
			ws.onopen = () => {
				console.log("[dsh-workbench] term ws open");
				scheduleResize();
			};
			// Live font switch + Ctrl+` activation for this terminal.
			let lastFocusSeq = drawerState.termFocusSeq;
			const offFont = subscribeDrawer(() => {
				const font = TERM_FONTS.find((f) => f.id === drawerState.termFont) ?? TERM_FONTS[0];
				try { term.setOption("fontFamily", font.family); } catch { /* noop */ }
				if (drawerState.termFocusSeq !== lastFocusSeq) {
					lastFocusSeq = drawerState.termFocusSeq;
					try { term.focus(); } catch { /* noop */ }
				}
			});
			disposedFont = offFont;
			if (paneId) termRegistry.set(paneId, { term, ws, fit });
		}).catch((error) => {
			console.warn("[dsh-workbench] xterm load failed:", error.message);
		});
		return () => {
			disposed = true;
			disposedFont?.();
			ro?.disconnect();
			// Detach, never destroy: the pty keeps running until the pane is
			// explicitly closed (destroyTerminalPane). The registry entry stays
			// so a later remount re-attaches this same terminal.
			if (term && term.element) {
				try { term.element.parentElement?.removeChild(term.element); } catch { /* noop */ }
			}
			termRef.current = null;
			wsRef.current = null;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	return h("div", { className: "dsh-term-host", ref: hostRef });
}

/** Terminal panel: tab bar (new/close) + one or more side-by-side panes per tab. */
function TerminalView({ sessionId }) {
	console.log("[dsh-workbench] TerminalView mounted, sessionId:", sessionId);
	// Tabs live at module level so any remount (workspace switch) restores
	// them; the panes re-attach their live terminals via termRegistry.
	const [tabs, setTabs] = useState(terminalState.tabs); // [{ id, title, panes: [{id, title}] }]
	const [activeTab, setActiveTabState] = useState(terminalState.activeTab);

	const setActiveTab = (id) => {
		terminalState.activeTab = id;
		setActiveTabState(id);
		schedulePersist();
	};
	const updateTabs = (updater) => {
		setTabs((current) => {
			const next = typeof updater === "function" ? updater(current) : updater;
			terminalState.tabs = next;
			schedulePersist();
			return next;
		});
	};

	const newTab = () => {
		if (terminalState.tabs.length >= 8) return; // cap resident ptys
		const id = `tab-${++tabIdSeq}`;
		const paneId = `pane-${++termIdSeq}`;
		const tab = { id, title: "终端", panes: [{ id: paneId, title: `终端 ${termIdSeq}` }] };
		console.log("[dsh-workbench] newTab:", id, paneId);
		updateTabs((current) => [...current, tab]);
		setActiveTab(id);
	};

	useEffect(() => {
		if (tabs.length === 0) newTab();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const active = tabs.find((t) => t.id === activeTab) ?? tabs[tabs.length - 1] ?? null;

	const splitPane = () => {
		if (!active) return;
		const paneId = `pane-${++termIdSeq}`;
		updateTabs((current) => current.map((t) => t.id === active.id
			? { ...t, panes: [...t.panes, { id: paneId, title: `终端 ${termIdSeq}` }] }
			: t));
	};

	const closeTab = (tabId) => {
		const tab = tabs.find((t) => t.id === tabId);
		tab?.panes.forEach((p) => destroyTerminalPane(p.id));
		const rest = tabs.filter((t) => t.id !== tabId);
		updateTabs(rest);
		if (rest.length === 0) {
			// Never leave the panel with no terminals: auto-create a fresh one.
			newTab();
			return;
		}
		setActiveTabState((cur) => {
			if (cur !== tabId) return cur;
			const next = rest[rest.length - 1].id;
			terminalState.activeTab = next;
			return next;
		});
	};

	const closePane = (tabId, paneId) => {
		destroyTerminalPane(paneId);
		updateTabs((current) => current.map((t) => {
			if (t.id !== tabId) return t;
			const panes = t.panes.filter((p) => p.id !== paneId);
			return { ...t, panes: panes.length > 0 ? panes : [{ id: `pane-${++termIdSeq}`, title: `终端 ${termIdSeq}` }] };
		}));
	};

	return h("div", { className: "dsh-terminal" },
		h("div", { className: "dsh-terminal-tabs", role: "tablist" },
			tabs.map((tab) => h("div", {
				key: tab.id,
				role: "tab",
				"aria-selected": tab.id === active?.id,
				className: clsx("dsh-terminal-tab", tab.id === active?.id && "dsh-terminal-tab-active"),
				onClick: () => setActiveTab(tab.id)
			},
				h("span", { className: "dsh-terminal-tab-name" }, tab.title),
				h("span", { className: "dsh-terminal-tab-count" }, tab.panes.length > 1 ? `${tab.panes.length}` : null),
				h("button", {
					type: "button",
					className: "dsh-terminal-tab-close",
					title: "关闭终端",
					onClick: (e) => { e.stopPropagation(); closeTab(tab.id); }
				}, h(Primitives.IconCloseOutline16, { size: 12 }))
			)),
			h("button", {
				type: "button",
				className: "dsh-terminal-new",
				title: "新建终端",
				onClick: newTab
			}, h(Primitives.IconPlusOutline16, { size: 14 })),
			active && h("button", {
				type: "button",
				className: "dsh-terminal-split",
				title: "纵向分屏 (Split)",
				onClick: splitPane
			}, "▐▌"),
			h("select", {
				className: "dsh-terminal-font",
				title: "终端字体",
				value: drawerState.termFont,
				onChange: (e) => {
					drawerState.termFont = e.target.value;
					schedulePersist();
					for (const listener of drawerState.listeners) listener();
				}
			}, installedTermFonts().map((f) => h("option", { key: f.id, value: f.id }, f.label)))
		),
		h("div", { className: "dsh-terminal-body" },
			active
				? active.panes.map((pane) => h("div", {
					key: pane.id,
					className: "dsh-term-pane"
				},
					h("div", { className: "dsh-term-pane-header" },
						h("span", { className: "dsh-term-pane-title" }, pane.title),
						active.panes.length > 1
							? h("button", {
								type: "button",
								className: "dsh-term-pane-close",
								title: "关闭此分屏",
								onClick: () => closePane(active.id, pane.id)
							}, h(Primitives.IconCloseOutline16, { size: 11 }))
							: null
					),
					h(XtermTerm, {
						paneId: pane.id,
						sessionId,
						onTitle: (term) => {
							// Mirror the shell's own title (if any) into the tab
							// — addressed by the pane's own tab, so background
							// tabs update too (not just the active one).
							term.onTitleChange?.((title) => {
								if (!title) return;
								updateTabs((current) => current.map((t) => {
									if (!t.panes.some((p) => p.id === pane.id)) return t;
									return { ...t, panes: t.panes.map((p) => p.id === pane.id ? { ...p, title } : p) };
								}));
							});
						}
					})
				))
				: h("div", { className: "dsh-files-empty" }, "无终端")
		)
	);
}

// ── drawer state: shared between the header trigger and the overlay ──

const DRAWER_MIN_WIDTH = 320;
const DRAWER_MAX_WIDTH = 4096;
const DRAWER_DEFAULT_WIDTH = 960;

const drawerState = {
	open: false,
	width: DRAWER_DEFAULT_WIDTH,
	theme: "vs-dark",
	gitDirty: false,
	filesDirty: false, // grep replace touched an open file's buffer (broadcast)
	activityView: "files",
	termFont: "maple",
	grepFocus: null, // "find" | "replace" — consumed by GrepPanel
	gitCount: 0, // total changes, for the activity-bar badge
	pendingOpenPath: null, // chat file link while the drawer is closed
	historyHeight: 260, // git history pane height (px)
	termFocusSeq: 0, // bumped to ask the active terminal to focus (Ctrl+`)
	listeners: /* @__PURE__ */ new Set()
};

const HISTORY_MIN_H = 100;
const HISTORY_MAX_H = 900;
function clampHistoryHeight(h) {
	return Math.min(HISTORY_MAX_H, Math.max(HISTORY_MIN_H, Math.round(h)));
}

// ── whole-workbench persistence: module state + localStorage snapshot ──
// Every UI state that must survive workspace switches, view switches, drawer
// close/reopen and even page reloads lives in the module-level stores above
// (drawerState / explorerState / panelState / terminalState). schedulePersist
// debounce-writes a JSON snapshot to localStorage; restoreWorkbench() runs
// once at plugin apply to rebuild the stores from that snapshot.

const WORKBENCH_KEY = "dsh-workbench:v2";
let persistTimer = null;

/** Synchronous snapshot write (debounce target + pagehide flush). */
function flushPersist() {
	if (persistTimer !== null) {
		clearTimeout(persistTimer);
		persistTimer = null;
	}
	try {
		// Cap the persisted session set (most recent first) so the snapshot
		// cannot grow unboundedly across many workspaces (localStorage quota).
		const allSessions = [...explorerState.bySession.entries()];
		const sessions = allSessions.slice(-8).map(([sid, e]) => {
			const panel = panelState.bySession.get(sid);
			return {
				sid,
				root: e.root,
				// Unsaved buffers survive reloads (capped to keep the
				// snapshot small); clean files only carry their path.
				openFiles: e.openFiles.map((f) => ({
					path: f.path,
					dirty: f.dirty === true,
					text: f.dirty === true && (f.text?.length ?? 0) <= 262144 ? f.text : void 0
				})),
				activePath: e.activePath,
				expanded: [...e.expanded],
				preview: e.preview ?? false,
				diffView: e.diffView ?? null,
				git: panel?.git ?? null,
				grep: panel?.grep ?? null
			};
		});
		const snapshot = {
			drawer: {
				open: drawerState.open,
				width: drawerState.width,
				theme: drawerState.theme,
				termFont: drawerState.termFont,
				activityView: drawerState.activityView,
				historyHeight: drawerState.historyHeight
			},
			sessions,
			tabs: terminalState.tabs,
			activeTab: terminalState.activeTab,
			termOpen: terminalState.open,
			termEverOpened: terminalState.everOpened
		};
		localStorage.setItem(WORKBENCH_KEY, JSON.stringify(snapshot));
	} catch { /* storage may be unavailable */ }
}

function schedulePersist() {
	if (persistTimer !== null) return;
	persistTimer = window.setTimeout(flushPersist, 800);
}

// Flush synchronously when the page goes away (refresh/close), so the very
// latest edits survive navigation.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
	window.addEventListener("pagehide", flushPersist);
}

function restoreWorkbench() {
	try {
		const raw = localStorage.getItem(WORKBENCH_KEY);
		if (!raw) return;
		const snap = JSON.parse(raw);
		if (snap.drawer) {
			if (typeof snap.drawer.width === "number") drawerState.width = clampDrawerWidth(snap.drawer.width);
			if (typeof snap.drawer.theme === "string") drawerState.theme = snap.drawer.theme;
			if (typeof snap.drawer.termFont === "string") drawerState.termFont = snap.drawer.termFont;
			if (typeof snap.drawer.activityView === "string") drawerState.activityView = snap.drawer.activityView;
			if (typeof snap.drawer.historyHeight === "number") drawerState.historyHeight = clampHistoryHeight(snap.drawer.historyHeight);
			drawerState.open = snap.drawer.open === true;
		}
		for (const s of snap.sessions ?? []) {
			if (!s.sid) continue;
			explorerState.bySession.set(s.sid, {
				root: s.root ?? "",
				// Dirty buffers restore their unsaved text immediately; clean
				// files restore as loading placeholders re-read from disk.
				openFiles: (s.openFiles ?? []).map((f) => typeof f === "string"
					? { path: f, text: "", dirty: false, savedText: "", mtimeMs: null, loading: true }
					: f.dirty === true
						// A dirty buffer whose text was NOT stored (oversized
						// snapshot cap) restores as a clean placeholder — never
						// as an empty dirty buffer, which Ctrl+S would write
						// over the real file.
						? f.text !== void 0 && f.text !== null
							? { path: f.path, text: f.text, dirty: true, savedText: "", mtimeMs: null, loading: false }
							: { path: f.path, text: "", dirty: false, savedText: "", mtimeMs: null, loading: true, lostUnsaved: true }
						: { path: f.path, text: "", dirty: false, savedText: "", mtimeMs: null, loading: true }),
				activePath: s.activePath ?? null,
				expanded: new Set(s.expanded ?? []),
				children: new Map(),
				// Only mark the tree as user-touched when there IS persisted
				// expansion state; otherwise the root defaults to expanded.
				touched: Array.isArray(s.expanded) && s.expanded.length > 0,
				preview: typeof s.preview === "boolean" ? s.preview : void 0,
				diffView: s.diffView ?? null
			});
			panelState.bySession.set(s.sid, {
				git: { collapsed: {}, logExpanded: {}, logFiles: {}, commitMsg: "", showLog: false, commits: [], ...(s.git ?? {}) },
				grep: { query: "", replaceText: "", caseSensitive: false, wholeWord: false, useRegex: false, context: 0, excludes: DEFAULT_EXCLUDES, includes: "", collapsed: {}, ...(s.grep ?? {}) }
			});
		}
		terminalState.tabs = Array.isArray(snap.tabs) ? snap.tabs : [];
		terminalState.activeTab = terminalState.tabs.some((t) => t?.id === snap.activeTab)
			? snap.activeTab
			: terminalState.tabs.length > 0 ? terminalState.tabs[terminalState.tabs.length - 1].id : null;
		terminalState.open = snap.termOpen === true;
		terminalState.everOpened = snap.termEverOpened === true || terminalState.tabs.length > 0;
		// Advance the id counters past every restored tab/pane id, so "new
		// tab" / "split" never collide with restored ids (duplicate keys,
		// wrong-tab close, shared xterm DOM across panes).
		for (const tab of terminalState.tabs) {
			const tm = /^tab-(\d+)$/.exec(tab?.id ?? "");
			if (tm) tabIdSeq = Math.max(tabIdSeq, Number(tm[1]));
			for (const pane of tab?.panes ?? []) {
				const pm = /^pane-(\d+)$/.exec(pane?.id ?? "");
				if (pm) termIdSeq = Math.max(termIdSeq, Number(pm[1]));
			}
		}
	} catch { /* corrupted snapshot: ignore */ }
}

function clampDrawerWidth(width) {
	// Never wider than the viewport (minus a small margin), never below the min.
	const viewportCap = typeof window !== "undefined" ? Math.max(DRAWER_MIN_WIDTH, window.innerWidth - 8) : DRAWER_MAX_WIDTH;
	return Math.min(DRAWER_MAX_WIDTH, viewportCap, Math.max(DRAWER_MIN_WIDTH, Math.round(width)));
}

function setFilesDrawer(open) {
	if (drawerState.open === open) return;
	drawerState.open = open;
	schedulePersist();
	for (const listener of drawerState.listeners) listener();
}

function subscribeDrawer(listener) {
	drawerState.listeners.add(listener);
	return () => {
		drawerState.listeners.delete(listener);
	};
}

function useDrawerOpen() {
	const [open, setOpen] = useState(drawerState.open);
	useEffect(() => subscribeDrawer(() => setOpen(drawerState.open)), []);
	return open;
}

/** Resize handle on the drawer's left edge; drag adjusts the persisted width. */
function DrawerResizer() {
	const dragRef = useRef(null);

	// Handlers live in a ref so pointerdown and cleanup always see the same
	// stable closures (no stale-reference leaks across re-renders).
	const handlersRef = useRef(null);
	if (handlersRef.current === null) {
		handlersRef.current = {
			onMove: (event) => {
				const drag = dragRef.current;
				if (!drag) return;
				// The drawer sits on the right: dragging left widens it.
				drawerState.width = clampDrawerWidth(drag.startWidth + (drag.startX - event.clientX));
				schedulePersist();
				for (const listener of drawerState.listeners) listener();
			},
			onUp: () => {
				dragRef.current = null;
				document.body.style.cursor = "";
				document.body.style.userSelect = "";
				window.removeEventListener("pointermove", handlersRef.current.onMove);
				window.removeEventListener("pointerup", handlersRef.current.onUp);
			}
		};
	}

	useEffect(() => () => {
		// Unmount cleanup: restore cursor even if a drag was interrupted.
		dragRef.current = null;
		document.body.style.cursor = "";
		document.body.style.userSelect = "";
		window.removeEventListener("pointermove", handlersRef.current.onMove);
		window.removeEventListener("pointerup", handlersRef.current.onUp);
	}, []);

	return h("div", {
		className: "dsh-files-resizer",
		role: "separator",
		"aria-orientation": "vertical",
		title: "拖拽调整宽度",
		onPointerDown: (event) => {
			event.preventDefault();
			dragRef.current = { startX: event.clientX, startWidth: drawerState.width };
			document.body.style.cursor = "col-resize";
			document.body.style.userSelect = "none";
			window.addEventListener("pointermove", handlersRef.current.onMove);
			window.addEventListener("pointerup", handlersRef.current.onUp);
		}
	});
}

// ── open-in-explorer: intercept chat file links ──

function isAbsolutePath(p) {
	return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\\\");
}

function joinPath(base, p) {
	return base.replace(/[\\/]+$/, "") + "/" + p.replace(/^[\\/]+/, "");
}

function openPathInExplorer(rawPath) {
	drawerState.pendingOpenPath = rawPath;
	setFilesDrawer(true);
}

/**
 * The chat's built-in file links (read/write/edit tool rows) call
 * host.openPath, which opens the OS default app. Intercept those clicks in
 * the document capture phase (before React's delegated handler) and route
 * the path into the Files drawer instead.
 */
function installFileLinkInterceptor() {
	const onCaptureClick = (event) => {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const button = target.closest("button");
		if (!button) return;
		const cls = typeof button.className === "string" ? button.className : "";
		if (!cls.endsWith("_fileLink")) return;
		if (!button.closest("[data-tool]")) return;
		const path = (button.textContent ?? "").trim();
		if (!path) return;
		event.preventDefault();
		event.stopPropagation();
		openPathInExplorer(path);
	};
	document.addEventListener("click", onCaptureClick, true);
	return () => document.removeEventListener("click", onCaptureClick, true);
}

/** Session-header action (top-right): opens the Files drawer without leaving the chat. */
function FilesHeaderAction(props) {
	const open = useDrawerOpen();
	return h("button", {
		type: "button",
		className: "dsh-files-header-action",
		"aria-pressed": open,
		title: "文件浏览器 (Files)",
		onClick: () => setFilesDrawer(!open)
	}, h(Primitives.IconPanelLeftOutline16, { size: 15 }));
}

/**
 * Render-error boundary around the workbench: a crash inside FilesView must
 * show a recoverable message instead of blanking the drawer (or the app).
 * (Null in environments without a full React, e.g. the bundle smoke test.)
 */
const DrawerErrorBoundary = React.Component
	? class DrawerErrorBoundary extends React.Component {
		constructor(props) {
			super(props);
			this.state = { error: null };
		}
		static getDerivedStateFromError(error) {
			return { error };
		}
		componentDidCatch(error, info) {
			console.error("[dsh-workbench] drawer crashed:", error, info);
		}
		render() {
			if (this.state.error) {
				return h("div", { className: "dsh-files-error", style: { padding: 16 } },
					h("div", null, `工作台渲染出错: ${this.state.error.message ?? String(this.state.error)}`),
					h("button", {
						type: "button",
						className: "dsh-git-commit-btn",
						style: { marginTop: 8 },
						onClick: () => this.setState({ error: null })
					}, "重试"));
			}
			return this.props.children;
		}
	}
	: null;

/** Overlay drawer: right-side panel with the file tree + editor. */
function FilesDrawer(props) {
	const open = useDrawerOpen();
	const useSessions = props.useSessions;
	const sessions = useSessions ? useSessions((s) => s) : null;
	const currentId = sessions?.current;
	const currentCwd = currentId !== void 0 ? sessions?.byId?.[currentId]?.cwd : void 0;
	const [width, setWidth] = useState(drawerState.width);
	useEffect(() => subscribeDrawer(() => setWidth(drawerState.width)), []);
	// The chosen theme colors the whole workbench, not just Monaco: the
	// overlay carries data-wb-theme so the CSS variable sets below cascade
	// over the entire drawer.
	const [wbTheme, setWbTheme] = useState(drawerState.theme);
	useEffect(() => subscribeDrawer(() => setWbTheme(drawerState.theme)), []);

	useEffect(() => {
		if (!open) return;
		const onKey = (event) => {
			if (event.key === "Escape") setFilesDrawer(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	// The drawer is hidden, not unmounted, when closed: unmounting would kill
	// the TerminalView's pty processes (and reset the terminal every reopen).
	// The overlay handles its own click-to-close, so display:none is enough.
	return h("div", {
		className: "dsh-files-overlay",
		"data-wb-theme": wbTheme,
		style: open ? void 0 : { display: "none" },
		"aria-hidden": open ? void 0 : true,
		onClick: (e) => { if (e.target === e.currentTarget) setFilesDrawer(false); }
	},
		h("div", { className: "dsh-files-drawer", role: "dialog", "aria-label": "Files", style: { width: `${width}px` } },
			h(DrawerResizer, null),
			DrawerErrorBoundary
				? h(DrawerErrorBoundary, null,
					h(FilesView, { sessionId: currentId, cwd: currentCwd, onClose: () => setFilesDrawer(false) })
				)
				: h(FilesView, { sessionId: currentId, cwd: currentCwd, onClose: () => setFilesDrawer(false) })
		)
	);
}

const filesToolview = {
	name: "files-toolview",
	inject: ["slots"],
	apply(ctx) {
		// Restore the whole-workbench snapshot (drawer, workspaces, panels,
		// terminal tabs) before any UI mounts.
		restoreWorkbench();
		// Trigger button in the session header's utility row (top right), right
		// after the "Session log" entry — the Files drawer opens without leaving
		// the chat. order 20 sorts it after session-log-download (default 0).
		ctx.slots.inject("conversation.session.header.utilities", () => ctx.slots.register({
			name: "conversation.session.header.utilities",
			id: "files-explorer",
			order: 20
		}, FilesHeaderAction));
		ctx.slots.inject("shell.overlay", () => ctx.slots.register({
			name: "shell.overlay",
			id: "files-explorer",
			order: 20
		}, FilesDrawer));
	}
};

exports.inject = inject;
exports.apply = apply;
