// Lightweight C# LSP client for the Files drawer.
//
// Talks to the host's /monaco-lsp WebSocket bridge (bare JSON-RPC messages),
// which forwards to a csharp-ls process over stdio. Implements just enough
// LSP for the editor features we surface: hover, go-to-definition (F12),
// find-references (Shift+F12), and document sync for open C# files.

"use strict";

// ── tiny JSON-RPC over WebSocket ──

class LspClient {
	constructor(url, readyTimeoutMs = 45000, requestTimeoutMs = 15000) {
		this.url = url;
		this.readyTimeoutMs = readyTimeoutMs;
		this.requestTimeoutMs = requestTimeoutMs;
		this.ws = null;
		this.nextId = 1;
		this.pending = new Map();
		this.listeners = new Set(); // server->client notifications (publishDiagnostics etc.)
		this.connectPromise = null;
		this.closed = false;
		this.disposed = false;
		this.retryCount = 0;
		this.retryTimer = null;
		this.reconnectSuppressed = false;
		this.generation = 0; // bumped on disconnect/rebuild to invalidate in-flight handshakes
	}

	/** Route status changes through the per-client hook (aggregated globally). */
	reportStatus(value) {
		if (typeof this.onStatus === "function") this.onStatus(value);
	}

	connect() {
		if (this.connectPromise) return this.connectPromise;
		this.connectPromise = new Promise((resolve, reject) => {
			const ws = new WebSocket(this.url);
			this.ws = ws;
			// Identity guard: every handler checks it still owns `ws`. A
			// rebuild() closes the old socket, and its (async) onclose may
			// fire AFTER a new connect() replaced this.ws — without the guard
			// the stale close would reset the fresh handshake mid-flight.
			const isCurrent = () => this.ws === ws;
			ws.onopen = () => {
				if (!isCurrent()) return;
				console.log("[dsh-workbench] LSP ws open:", this.url);
				resolve();
			};
			ws.onerror = (event) => {
				if (!isCurrent()) return;
				console.warn("[dsh-workbench] LSP ws error:", event.message ?? "");
				this.handleDisconnect(new Error("LSP WebSocket error"));
				reject(new Error("LSP WebSocket error"));
			};
			ws.onclose = () => {
				if (!isCurrent()) return;
				console.warn("[dsh-workbench] LSP ws closed");
				this.handleDisconnect(new Error("LSP connection closed"));
			};
			ws.onmessage = (event) => {
				if (!isCurrent()) return; // stale socket: ignore late messages
				let message;
				try {
					message = JSON.parse(event.data);
				} catch {
					return;
				}
				if (message.id !== void 0) {
					const entry = this.pending.get(message.id);
					if (entry) {
						this.pending.delete(message.id);
						if (entry.timer !== void 0) clearTimeout(entry.timer);
						if (message.error) entry.reject(new Error(message.error.message ?? "LSP error"));
						else entry.resolve(message.result);
					}
				} else {
					for (const listener of this.listeners) listener(message);
					try {
						this.notificationHook?.(message);
					} catch { /* hook errors must not break the socket */ }
				}
			};
		});
		return this.connectPromise;
	}

	/**
	 * Teardown on socket loss. Resets every state bit so the next request
	 * reconnects and re-runs the handshake, then auto-reconnects with
	 * exponential backoff (1s→30s cap). Open documents are re-announced after
	 * the new handshake.
	 */
	handleDisconnect(error) {
		// Re-entry guard: a browser socket fires onerror AND onclose for one
		// failure — running this twice doubles retryCount and schedules two
		// overlapping reconnect paths. The guard clears on the next macrotask.
		if (this.disconnecting) return;
		this.disconnecting = true;
		queueMicrotask(() => { this.disconnecting = false; });
		this.generation++;
		for (const [, entry] of this.pending) {
			if (entry.timer !== void 0) clearTimeout(entry.timer);
			entry.reject(error);
		}
		this.pending.clear();
		this.ws = null;
		this.connectPromise = null;
		this.closed = false; // allow the next connect() to retry
		this.initialized = false;
		this.initializing = null;
		this.projectReady = false;
		this.projectReadyPromise = null;
		this.pendingNotifications = [];
		this.reportStatus("connecting");
		if (this.disposed || this.reconnectSuppressed) return;
		// Give up after repeated handshake failures (e.g. the language server
		// binary is not installed): endless reconnecting would leave the
		// status stuck on "connecting" forever with no terminal state.
		if (this.handshakeFailures >= 5) {
			this.reconnectSuppressed = true;
			this.reportStatus("error");
			console.warn(`[dsh-workbench] LSP ${this.url} gave up after ${this.handshakeFailures} failed handshakes (server missing?)`);
			return;
		}
		const delay = Math.min(30000, 1000 * Math.pow(2, this.retryCount++));
		this.retryTimer = setTimeout(() => {
			this.retryTimer = null;
			if (this.disposed) return;
			// Re-run the handshake eagerly so status recovers without user
			// action; document replay happens once initialized.
			this.ensureInitialized().then(() => this.replayOpenDocuments()).catch(() => {});
		}, delay);
	}

	/** Full teardown for a workspace-root change: new socket, new handshake. */
	rebuild() {
		this.reconnectSuppressed = true;
		this.retryCount = 0;
		if (this.retryTimer !== null) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		this.generation++;
		for (const [, entry] of this.pending) {
			if (entry.timer !== void 0) clearTimeout(entry.timer);
			entry.reject(new Error("LSP workspace changed"));
		}
		this.pending.clear();
		try { this.ws?.close(); } catch { /* noop */ }
		this.ws = null;
		this.connectPromise = null;
		this.closed = false;
		this.initialized = false;
		this.initializing = null;
		this.projectReady = false;
		this.projectReadyPromise = null;
		this.pendingNotifications = [];
		this.reconnectSuppressed = false;
		this.reportStatus("idle");
		// Eager re-handshake so semantic features work on the next request;
		// openDocuments are re-announced after the new handshake.
		this.ensureInitialized().then(() => this.replayOpenDocuments()).catch(() => {});
	}

	/** Re-announce all open documents (after reconnect / root change). */
	replayOpenDocuments() {
		if (!this.initialized) return;
		for (const [uri, entry] of openDocuments) {
			if (entry.client !== this) continue;
			const model = entry.model;
			let text = "";
			try { text = model?.getValue?.() ?? ""; } catch { text = ""; }
			this.notify("textDocument/didOpen", {
				textDocument: { uri, languageId: entry.languageId ?? "plaintext", version: 1, text }
			});
		}
	}

	async request(method, params) {
		this.touched = true; // this client is actually being used
		await this.ensureInitialized();
		// `closed` is reset during reconnect handling, so guard on the socket
		// itself: never write into a dead/absent connection.
		if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
			throw new Error("LSP connection not open");
		}
		// Semantic requests wait for the workspace to finish loading; the
		// server returns empty results before then.
		if (/^(textDocument\/|workspace\/)/.test(method)) {
			await this.waitProjectReady();
		}
		const id = this.nextId++;
		console.log(`[dsh-workbench] LSP -> ${method} (id ${id})`, JSON.stringify(params)?.slice(0, 160));
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`LSP request timeout: ${method}`));
			}, this.requestTimeoutMs);
			this.pending.set(id, {
				timer,
				resolve: (value) => {
					clearTimeout(timer);
					console.log(`[dsh-workbench] LSP <- ${method} (id ${id})`, JSON.stringify(value)?.slice(0, 160));
					resolve(value);
				},
				reject: (error) => {
					clearTimeout(timer);
					console.warn(`[dsh-workbench] LSP <- ${method} (id ${id}) ERROR:`, error.message);
					reject(error);
				}
			});
			this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		});
	}

	notify(method, params) {
		this.touched = true; // this client is actually being used
		const message = JSON.stringify({ jsonrpc: "2.0", method, params });
		console.log(`[dsh-workbench] LSP notify: ${method}`, params?.textDocument?.uri ?? "");
		if (!this.ws || this.closed) return; // replay handles re-announcement
		if (!this.initialized) {
			(this.pendingNotifications ??= []).push(message);
			// Kick the handshake if it has not started; notifications before
			// initialize are held until the server is ready.
			this.ensureInitialized().catch(() => {});
			return;
		}
		this.ws.send(message);
	}

	/**
	 * Connect and run the LSP initialize handshake once. The rootUri must be
	 * set (via setWorkspaceRoot) before the first request; until then requests
	 * wait.
	 */
	async ensureInitialized() {
		if (this.initialized) return;
		if (this.initializing) return this.initializing;
		const generation = this.generation;
		this.initializing = (async () => {
			this.reportStatus("connecting");
			// NEVER handshake with the "file:///" default root: csharp-ls
			// would scan the whole drive and crash on unreadable dirs (e.g.
			// C:\Config.Msi). Wait for setWorkspaceRoot to supply a real one.
			const deadline = Date.now() + 10000;
			while (!this.rootUri && !this.disposed) {
				if (Date.now() > deadline) {
					throw new Error("LSP workspace root not set (session unavailable?)");
				}
				await new Promise((resolve) => setTimeout(resolve, 200));
			}
			await this.connect();
			if (this.closed) throw new Error("LSP connection closed");
			const rootUri = this.rootUri ?? "";
			// Final guard: "file:///" (drive root) must NEVER reach the server
			// — csharp-ls scans the whole drive and crashes on unreadable
			// directories. Anything but a real path aborts the handshake.
			if (!rootUri || rootUri === "file:///" || rootUri === "file://") {
				throw new Error("LSP workspace root not set (invalid rootUri)");
			}
			const response = await this.rawRequest("initialize", {
				processId: null,
				rootUri,
				capabilities: {},
				workspaceFolders: [{ uri: rootUri, name: "workspace" }]
			});
			if (generation !== this.generation) throw new Error("LSP workspace changed mid-handshake");
			this.serverCapabilities = response?.capabilities ?? {};
			this.notifyInitialized();
			this.initialized = true;
			this.retryCount = 0; // a successful handshake resets the backoff
			const queued = this.pendingNotifications ?? [];
			this.pendingNotifications = [];
			for (const message of queued) this.ws.send(message);
			console.log("[dsh-workbench] LSP initialized, capabilities:",
				Object.keys(this.serverCapabilities).filter((k) => /Provider$/.test(k)).join(", "));
			this.reportStatus("analyzing"); // project (re)load in progress
		})();
		try {
			await this.initializing;
			this.handshakeFailures = 0;
		} catch (error) {
			this.initializing = null;
			this.handshakeFailures++;
			this.reportStatus("error");
			console.error(`[dsh-workbench] LSP initialize failed (${this.url}):`, error?.message ?? error);
			throw error;
		}
	}

	/**
	 * Wait until the server reports its workspace is loaded (solution/project
	 * finished loading) or a timeout elapses. Requests against not-yet-loaded
	 * projects return empty results, so hover/definition/references wait for
	 * readiness up to a bounded time.
	 */
	waitProjectReady(timeoutMs) {
		if (this.projectReady) return Promise.resolve();
		if (this.projectReadyPromise) return this.projectReadyPromise;
		let timer = null;
		this.projectReadyPromise = new Promise((resolve) => {
			const check = () => {
				if (this.projectReady) {
					cleanup();
					resolve();
				}
			};
			const cleanup = () => {
				if (timer !== null) clearTimeout(timer);
				this.projectReadyListeners?.delete(check);
			};
			this.projectReadyListeners ??= new Set();
			this.projectReadyListeners.add(check);
			// The server emits window/logMessage while loading; watch for the
			// solution-finished marker, and also accept diagnostics arriving
			// (a sign the workspace is live).
			const onNotification = (message) => {
				if (message.method === "window/logMessage") {
					const text = message.params?.message ?? "";
					// csharp-ls: "Finished loading solution ..."; tsserver
					// (typescript-language-server): "Project '...' loaded" etc.
					if (/finished loading|loaded project|project .* loaded/i.test(text)) {
						this.projectReady = true;
						this.reportStatus("ready");
						check();
					}
				} else if (message.method === "window/showMessage") {
					console.warn("[dsh-workbench] LSP server message:", message.params?.message ?? "");
				} else if (message.method === "textDocument/publishDiagnostics") {
					// Diagnostics for a doc we know: workspace is live enough.
					this.projectReady = true;
					this.reportStatus("ready");
					check();
				}
			};
			this.notificationHook = onNotification;
			timer = setTimeout(() => {
				// Time out but stay usable: mark ready so requests flow anyway.
				this.projectReady = true;
				this.reportStatus("ready");
				check();
			}, timeoutMs ?? this.readyTimeoutMs);
		});
		return this.projectReadyPromise;
	}

	/** Raw request that bypasses ensureInitialized (used by the handshake itself). */
	rawRequest(method, params) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`LSP request timeout: ${method}`));
			}, 30000);
			this.pending.set(id, {
				timer,
				resolve: (value) => { clearTimeout(timer); resolve(value); },
				reject: (error) => { clearTimeout(timer); reject(error); }
			});
			this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		});
	}

	notifyInitialized() {
		this.ws.send(JSON.stringify({ jsonrpc: "2.0", method: "initialized", params: {} }));
	}

	onNotification(listener) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	dispose() {
		this.disposed = true;
		this.generation++;
		if (this.retryTimer !== null) {
			clearTimeout(this.retryTimer);
			this.retryTimer = null;
		}
		deleteStatus(this.url);
		try { this.ws?.close(); } catch { /* noop */ }
		for (const [, entry] of this.pending) {
			if (entry.timer !== void 0) clearTimeout(entry.timer);
			entry.reject(new Error("LSP disposed"));
		}
		this.pending.clear();
	}
}

// ── URI helpers ──

function pathToUri(path) {
	return "file:///" + String(path).replace(/\\/g, "/").replace(/^\/?/, "");
}

/**
 * Canonical LSP URI for a disk path. Used for every wire request/notification
 * — NEVER model.uri.toString(), because Monaco's Uri implementation mis-reads
 * Windows drive letters as an authority (file:///g%3A/...), which never
 * matches the server's file:///G:/... spelling.
 */
function canonicalUri(path) {
	return "file:///" + String(path).replace(/\\/g, "/").replace(/^\/+/, "");
}

/** The disk path we attached to a Monaco model (see attachModelPath). */
function modelPath(model) {
	return model?.__dshPath;
}

/**
 * Attach the disk path to a Monaco model so the LSP layer can build canonical
 * URIs without round-tripping through Monaco's Uri stringification.
 */
function attachModelPath(model, path) {
	if (model) model.__dshPath = path;
}

function positionOf(monaco, model, offset) {
	// Monaco line/column are 1-based; LSP positions are 0-based.
	const pos = model.getPositionAt(offset);
	return { line: pos.lineNumber - 1, character: pos.column - 1 };
}

// ── shared clients: one LspClient per language-server URL ──

const CSharpLangIds = new Set(["csharp", "csharp.razor"]);
const TsLangIds = new Set(["typescript", "javascript", "typescriptreact", "javascriptreact"]);
const ALL_LSP_LANGS = new Set([...CSharpLangIds, ...TsLangIds]);

const clientsByUrl = new Map(); // ws url -> LspClient

// The workspace root the drawer last resolved. Clients are created lazily
// (first didOpen/request per language), possibly AFTER setWorkspaceRoot ran,
// so new clients inherit this instead of starting with an unset rootUri.
let currentRootUri = null;

/** Observable status: "idle" | "connecting" | "analyzing" | "ready" | "error". */
const statusListeners = new Set();
let statusValue = "idle";
const statusByUrl = new Map(); // ws url -> status; aggregated into statusValue

function aggregateStatus() {
	// connecting outranks ready: a server mid-reconnect must be visible even
	// when the other server is idle-ready.
	const order = { idle: 0, analyzing: 1, ready: 2, connecting: 3, error: 4 };
	let worst = "idle";
	for (const value of statusByUrl.values()) {
		if ((order[value] ?? 0) > (order[worst] ?? 0)) worst = value;
	}
	return worst;
}

function reportStatus(url, value) {
	statusByUrl.set(url, value);
	const next = aggregateStatus();
	if (statusValue === next) return;
	statusValue = next;
	for (const listener of statusListeners) listener(next);
}

function deleteStatus(url) {
	statusByUrl.delete(url);
	const next = aggregateStatus();
	if (statusValue === next) return;
	statusValue = next;
	for (const listener of statusListeners) listener(next);
}

function getLspStatus() {
	return statusValue;
}

/** Per-server status map (url -> status) for status-bar detail tooltips. */
function getLspStatuses() {
	return Object.fromEntries(statusByUrl);
}

function onLspStatus(listener) {
	statusListeners.add(listener);
	return () => statusListeners.delete(listener);
}

/**
 * Get (or create) the LSP client for a language: C# rides /monaco-lsp,
 * TypeScript/JavaScript ride /monaco-lsp-ts.
 */
function getLspClient(lang) {
	const isTs = TsLangIds.has(lang);
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	const url = isTs ? `${proto}//${location.host}/monaco-lsp-ts` : `${proto}//${location.host}/monaco-lsp`;
	let client = clientsByUrl.get(url);
	if (!client) {
		// csharp-ls is slow on first semantic queries (large solutions take
		// >15s to build their model), so give it a generous request timeout.
		client = new LspClient(url, isTs ? 15000 : 45000, isTs ? 15000 : 45000);
		client.rootUri = currentRootUri ?? void 0;
		client.onStatus = (value) => reportStatus(url, value);
		clientsByUrl.set(url, client);
	}
	return client;
}

/**
 * Point every LSP server at the session workspace root. Call once the
 * explorer knows the root; the initialize handshake (and thus all requests)
 * waits for this. A root change tears clients down and rebuilds them (new
 * socket, new handshake, documents re-announced).
 */
function setWorkspaceRoot(root) {
	if (!root || typeof root !== "string") return;
	currentRootUri = pathToUri(root);
	const uri = currentRootUri;
	for (const client of clientsByUrl.values()) {
		if (client.rootUri === uri) continue;
		const alreadySet = client.rootUri !== void 0;
		client.rootUri = uri;
		if (alreadySet) {
			// Root changed on a live client: tear down and rebuild.
			client.rebuild();
		} else if (client.touched) {
			// First root: kick the handshake only for clients that were
			// actually used (a didOpen/request set `touched`). Untouched
			// clients (e.g. tsserver for a C#-only workspace) stay dormant —
			// their first use after this will pick up currentRootUri.
			client.ensureInitialized().catch(() => {});
		}
	}
}

/** Optional file-content loader for cross-file navigation (set by the drawer). */
let fileLoader = null;
function setFileLoader(loader) {
	fileLoader = loader;
}

/** Convert a file:// URI to a local path (G:/x/y.cs). */
function uriToPath(uri) {
	if (!uri.startsWith("file:///")) return uri;
	return decodeURIComponent(uri.slice("file:///".length)).replace(/\//g, "\\");
}

/**
 * Make sure a Monaco model exists for a location's URI. The drawer's file
 * loader (setFileLoader) supplies content for files not yet open, so
 * cross-file definitions/references can navigate and open automatically.
 */
async function ensureModelForLocation(monaco, loc) {
	if (monaco.editor.getModel(loc.uri)) return;
	if (!fileLoader) return;
	const path = modelPathFromUri(loc.uri);
	try {
		const text = await fileLoader(path);
		if (typeof text === "string") {
			const lower = path.toLowerCase();
			const langId = lower.endsWith(".cs") ? "csharp"
				: lower.endsWith(".tsx") ? "typescriptreact"
					: lower.endsWith(".ts") ? "typescript"
						: lower.endsWith(".jsx") ? "javascriptreact"
							: lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs") ? "javascript"
								: "plaintext";
			const model = monaco.editor.createModel(text, langId, loc.uri);
			attachModelPath(model, path);
		}
	} catch (error) {
		console.warn("[dsh-workbench] cannot load target file:", path, error.message);
	}
}

/**
 * Install Monaco language features (hover / definition / references) for a
 * set of language ids, each backed by its own LSP client (C# vs TS/JS).
 * Register once per Monaco instance per language set.
 */
function installSemanticLsp(monaco, languageIds, flag) {
	if (monaco[flag]) return;
	monaco[flag] = true;
	for (const langId of languageIds) {
		const client = getLspClient(langId);
		monaco.languages.registerHoverProvider(langId, {
			provideHover: async (model, position) => {
				const path = modelPath(model);
				const uri = canonicalUri(path ?? model.uri.toString());
				const params = {
					textDocument: { uri },
					position: { line: position.lineNumber - 1, character: position.column - 1 }
				};
				try {
					const result = await client.request("textDocument/hover", params);
					if (!result?.contents) return null;
					const value = Array.isArray(result.contents)
						? result.contents.map((c) => typeof c === "string" ? c : c.value).join("\n\n")
						: typeof result.contents === "string" ? result.contents : result.contents.value;
					return { contents: [{ value }] };
				} catch {
					return null;
				}
			}
		});
		monaco.languages.registerDefinitionProvider(langId, {
			provideDefinition: async (model, position) => {
				const path = modelPath(model);
				const uri = canonicalUri(path ?? model.uri.toString());
				const params = {
					textDocument: { uri },
					position: { line: position.lineNumber - 1, character: position.column - 1 }
				};
				try {
					const result = await client.request("textDocument/definition", params);
					const locations = toLocations(monaco, result);
					if (locations) for (const loc of locations) await ensureModelForLocation(monaco, loc);
					console.log(`[dsh-workbench] definition provider -> ${locations?.length ?? 0} locations`);
					return locations;
				} catch (error) {
					console.warn("[dsh-workbench] definition provider error:", error?.message ?? error);
					return null;
				}
			}
		});
		monaco.languages.registerReferenceProvider(langId, {
			provideReferences: async (model, position) => {
				const path = modelPath(model);
				const uri = canonicalUri(path ?? model.uri.toString());
				const params = {
					textDocument: { uri },
					position: { line: position.lineNumber - 1, character: position.column - 1 },
					context: { includeDeclaration: true }
				};
				try {
					const result = await client.request("textDocument/references", params);
					const locations = toLocations(monaco, result);
					if (locations) for (const loc of locations) await ensureModelForLocation(monaco, loc);
					return locations;
				} catch {
					return null;
				}
			}
		});
	}
}

function installCSharpLsp(monaco) {
	installSemanticLsp(monaco, ["csharp"], "__dshCsharpLspInstalled");
}

function installTsLsp(monaco) {
	installSemanticLsp(monaco, ["typescript", "javascript", "typescriptreact", "javascriptreact"], "__dshTsLspInstalled");
}

/** Disk path from a server-side file:// URI. */
function modelPathFromUri(uri) {
	const str = typeof uri === "string" ? uri : uri.toString();
	return uriToPath(str);
}

/**
 * Build a Monaco location from a server location. The returned Uri is looked
 * up against (or created for) an existing model via getModel, so Monaco's own
 * URI stringification never round-trips.
 */
function toLocations(monaco, result) {
	if (!result) return null;
	const list = Array.isArray(result) ? result : [result];
	const out = [];
	for (const loc of list) {
		if (!loc) continue;
		// LSP LocationLink entries carry targetUri/targetRange; plain
		// Location entries carry uri/range. Accept both.
		const rawUri = loc.targetUri ?? loc.uri;
		const rawRange = loc.targetRange ?? loc.range;
		if (!rawUri || !rawRange) continue;
		const path = modelPathFromUri(rawUri);
		let uri = findModelUriByPath(monaco, path);
		if (!uri) {
			// No model yet: build a Uri.from handle; ensureModelForLocation
			// (called by providers after toLocations) creates the model.
			uri = monaco.Uri.from({ scheme: "file", path: "/" + path.replace(/\\/g, "/").replace(/^\/+/, "") });
		}
		out.push({
			uri,
			range: new monaco.Range(
				rawRange.start.line + 1,
				rawRange.start.character + 1,
				rawRange.end.line + 1,
				rawRange.end.character + 1
			)
		});
	}
	return out.length > 0 ? out : null;
}

/** Find an existing model whose attached disk path matches, else undefined. */
function findModelUriByPath(monaco, path) {
	const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
	const target = norm(path);
	for (const model of monaco.editor.getModels()) {
		const p = modelPath(model);
		if (p && norm(p) === target) return model.uri;
	}
	return void 0;
}

// ── document lifecycle for open C# / TS / JS files ──

const openDocuments = new Map(); // monaco uri string -> { client, version }

/**
 * Announce an opened document to its LSP server (textDocument/didOpen).
 * Call after the editor model holds the initial content.
 */
function lspDidOpen(monaco, model, owner = "editor") {
	const lang = model.getLanguageId();
	if (!ALL_LSP_LANGS.has(lang)) return;
	const client = getLspClient(lang);
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	if (openDocuments.has(uri)) return; // already announced (by editor or diff)
	openDocuments.set(uri, { client, version: 1, model, languageId: lang, owner });
	client.notify("textDocument/didOpen", {
		textDocument: {
			uri,
			languageId: lang,
			version: 1,
			text: model.getValue()
		}
	});
}

/**
 * Announce a change (full content sync) — textDocument/didChange.
 */
function lspDidChange(monaco, model) {
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	const entry = openDocuments.get(uri);
	if (!entry) return;
	entry.version += 1;
	entry.client.notify("textDocument/didChange", {
		textDocument: { uri, version: entry.version },
		contentChanges: [{ text: model.getValue() }]
	});
}

/**
 * Announce a save — textDocument/didSave.
 */
function lspDidSave(monaco, model) {
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	const entry = openDocuments.get(uri);
	if (!entry) return;
	entry.client.notify("textDocument/didSave", {
		textDocument: { uri }
	});
}

/**
 * Drop a closed document — textDocument/didClose. `owner` scopes the close:
 * the diff view must not tear down the editor's live document for the same
 * URI (both share one server-side document).
 */
function lspDidClose(monaco, model, owner = "editor") {
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	const entry = openDocuments.get(uri);
	if (!entry || entry.owner !== owner) return;
	openDocuments.delete(uri);
	entry.client.notify("textDocument/didClose", {
		textDocument: { uri }
	});
}

/**
 * Manually jump to a definition. Monaco standalone has NO
 * `editor.action.goToDefinition` command (that is a VS Code integration), so
 * F12 must drive the LSP directly and switch the editor to the target model.
 * Cross-file targets are loaded via fileLoader (setFileLoader), attached, and
 * announced to the LSP; the caller (editor layer) picks the new model up.
 */
async function goToDefinition(monaco, editor) {
	const model = editor.getModel();
	const position = editor.getPosition();
	if (!model || !position) return;
	const lang = model.getLanguageId();
	if (!ALL_LSP_LANGS.has(lang)) return;
	const client = getLspClient(lang);
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	try {
		const result = await client.request("textDocument/definition", {
			textDocument: { uri },
			position: { line: position.lineNumber - 1, character: position.column - 1 }
		});
		const locations = toLocations(monaco, result);
		if (!locations || locations.length === 0) return;
		for (const loc of locations) await ensureModelForLocation(monaco, loc);
		const target = locations[0];
		const targetModel = monaco.editor.getModel(target.uri);
		if (!targetModel) return;
		editor.setModel(targetModel);
		lspDidOpen(monaco, targetModel);
		const line = target.range.startLineNumber;
		editor.setPosition({ lineNumber: line, column: target.range.startColumn });
		editor.revealLineInCenter(line);
		editor.focus();
	} catch (error) {
		console.warn("[dsh-workbench] goToDefinition failed:", error?.message ?? error);
	}
}

export {
	LspClient,
	getLspClient,
	setWorkspaceRoot,
	setFileLoader,
	getLspStatus,
	getLspStatuses,
	onLspStatus,
	installCSharpLsp,
	installTsLsp,
	goToDefinition,
	attachModelPath,
	modelPath,
	lspDidOpen,
	lspDidChange,
	lspDidSave,
	lspDidClose
};
