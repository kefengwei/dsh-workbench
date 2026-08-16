// Lightweight C# LSP client for the Files drawer.
//
// Talks to the host's /monaco-lsp WebSocket bridge (bare JSON-RPC messages),
// which forwards to a csharp-ls process over stdio. Implements just enough
// LSP for the editor features we surface: hover, go-to-definition (F12),
// find-references (Shift+F12), and document sync for open C# files.

"use strict";

// ── tiny JSON-RPC over WebSocket ──

class LspClient {
	constructor(url) {
		this.url = url;
		this.ws = null;
		this.nextId = 1;
		this.pending = new Map();
		this.listeners = new Set(); // server->client notifications (publishDiagnostics etc.)
		this.ready = null;
		this.closed = false;
	}

	connect() {
		if (this.ready) return this.ready;
		this.ready = new Promise((resolve, reject) => {
			const ws = new WebSocket(this.url);
			this.ws = ws;
			ws.onopen = () => {
				console.log("[dsh-workbench] LSP ws open:", this.url);
				resolve();
			};
			ws.onerror = (event) => {
				this.closed = true;
				console.warn("[dsh-workbench] LSP ws error:", event.message ?? "");
				reject(new Error("LSP WebSocket error"));
			};
			ws.onclose = () => {
				console.warn("[dsh-workbench] LSP ws closed");
				this.closed = true;
				for (const [, entry] of this.pending) entry.reject(new Error("LSP connection closed"));
				this.pending.clear();
			};
			ws.onmessage = (event) => {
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
		return this.ready;
	}

	async request(method, params) {
		await this.ensureInitialized();
		if (this.closed) throw new Error("LSP connection closed");
		// Semantic requests wait for the workspace to finish loading; the
		// server returns empty results before then.
		if (/^(textDocument\/|workspace\/)/.test(method)) {
			await this.waitProjectReady();
		}
		const id = this.nextId++;
		console.log(`[dsh-workbench] LSP -> ${method} (id ${id})`, JSON.stringify(params)?.slice(0, 160));
		return new Promise((resolve, reject) => {
			this.pending.set(id, {
				resolve: (value) => {
					console.log(`[dsh-workbench] LSP <- ${method} (id ${id})`, JSON.stringify(value)?.slice(0, 160));
					resolve(value);
				},
				reject: (error) => {
					console.warn(`[dsh-workbench] LSP <- ${method} (id ${id}) ERROR:`, error.message);
					reject(error);
				}
			});
			this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
		});
	}

	notify(method, params) {
		if (!this.ws || this.closed) return;
		const message = JSON.stringify({ jsonrpc: "2.0", method, params });
		console.log(`[dsh-workbench] LSP notify: ${method}`, params?.textDocument?.uri ?? "");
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
		this.initializing = (async () => {
			setStatus("connecting");
			await this.connect();
			if (this.closed) throw new Error("LSP connection closed");
			const rootUri = this.rootUri ?? "file:///";
			const response = await this.rawRequest("initialize", {
				processId: null,
				rootUri,
				capabilities: {},
				workspaceFolders: [{ uri: rootUri, name: "workspace" }]
			});
			this.serverCapabilities = response?.capabilities ?? {};
			this.notifyInitialized();
			this.initialized = true;
			const queued = this.pendingNotifications ?? [];
			this.pendingNotifications = [];
			for (const message of queued) this.ws.send(message);
			console.log("[dsh-workbench] LSP initialized, capabilities:",
				Object.keys(this.serverCapabilities).filter((k) => /Provider$/.test(k)).join(", "));
			setStatus("analyzing"); // project (re)load in progress
		})();
		try {
			await this.initializing;
		} catch (error) {
			this.initializing = null;
			setStatus("error");
			throw error;
		}
	}

	/**
	 * Wait until the server reports its workspace is loaded (solution/project
	 * finished loading) or a timeout elapses. Requests against not-yet-loaded
	 * projects return empty results, so hover/definition/references wait for
	 * readiness up to a bounded time.
	 */
	waitProjectReady(timeoutMs = 45000) {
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
					if (/finished loading solution|finished loading project/i.test(text)) {
						this.projectReady = true;
						setStatus("ready");
						check();
					}
				} else if (message.method === "textDocument/publishDiagnostics") {
					// Diagnostics for a doc we know: workspace is live enough.
					this.projectReady = true;
					setStatus("ready");
					check();
				}
			};
			this.notificationHook = onNotification;
			timer = setTimeout(() => {
				// Time out but stay usable: mark ready so requests flow anyway.
				this.projectReady = true;
				setStatus("ready");
				check();
			}, timeoutMs);
		});
		return this.projectReadyPromise;
	}

	/** Raw request that bypasses ensureInitialized (used by the handshake itself). */
	rawRequest(method, params) {
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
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
		this.closed = true;
		try { this.ws?.close(); } catch { /* noop */ }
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

// ── shared singleton ──

let shared = null;

/** Observable status: "idle" | "connecting" | "analyzing" | "ready" | "error". */
const statusListeners = new Set();
let statusValue = "idle";

function setStatus(value) {
	if (statusValue === value) return;
	statusValue = value;
	for (const listener of statusListeners) listener(value);
}

function getLspStatus() {
	return statusValue;
}

function onLspStatus(listener) {
	statusListeners.add(listener);
	return () => statusListeners.delete(listener);
}

/**
 * Get (or create) the shared C# LSP client bound to the current page origin.
 */
function getLspClient() {
	if (!shared) {
		const proto = location.protocol === "https:" ? "wss:" : "ws:";
		shared = new LspClient(`${proto}//${location.host}/monaco-lsp`);
	}
	return shared;
}

/**
 * Point the LSP server at the session workspace root. Call once the explorer
 * knows the root; the initialize handshake (and thus all requests) waits for
 * this.
 */
function setWorkspaceRoot(root) {
	if (!root || typeof root !== "string") return;
	const client = getLspClient();
	const uri = pathToUri(root);
	if (client.rootUri === uri) return;
	client.rootUri = uri;
	// A root change invalidates any in-flight handshake.
	if (client.initialized) {
		client.initialized = false;
		client.initializing = null;
	}
	setStatus("idle");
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
			const langId = path.toLowerCase().endsWith(".cs") ? "csharp" : "plaintext";
			const model = monaco.editor.createModel(text, langId, loc.uri);
			attachModelPath(model, path);
		}
	} catch (error) {
		console.warn("[dsh-workbench] cannot load target file:", path, error.message);
	}
}

/**
 * Install Monaco language features for C# backed by the LSP client.
 * Register once per Monaco instance.
 */
function installCSharpLsp(monaco) {
	if (monaco.__dshCsharpLspInstalled) return;
	monaco.__dshCsharpLspInstalled = true;

	const client = getLspClient();

	// Hover
	monaco.languages.registerHoverProvider("csharp", {
		provideHover: async (model, position) => {
			const path = modelPath(model);
			const uri = canonicalUri(path ?? model.uri.toString());
			console.log("[dsh-workbench] hover requested:", uri, position.lineNumber, position.column);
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

	// Go to definition (F12 / Ctrl+Click)
	monaco.languages.registerDefinitionProvider("csharp", {
		provideDefinition: async (model, position) => {
			const path = modelPath(model);
			const uri = canonicalUri(path ?? model.uri.toString());
			console.log("[dsh-workbench] definition requested:", uri, position.lineNumber, position.column);
			const params = {
				textDocument: { uri },
				position: { line: position.lineNumber - 1, character: position.column - 1 }
			};
			try {
				const result = await client.request("textDocument/definition", params);
				const locations = toLocations(monaco, result);
				if (locations) for (const loc of locations) await ensureModelForLocation(monaco, loc);
				return locations;
			} catch {
				return null;
			}
		}
	});

	// Find references (Shift+F12)
	monaco.languages.registerReferenceProvider("csharp", {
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
		if (!loc?.uri || loc.range === void 0) continue;
		const path = modelPathFromUri(loc.uri);
		let uri = findModelUriByPath(monaco, path);
		if (!uri) {
			// No model yet: build a Uri.from handle; ensureModelForLocation
			// (called by providers after toLocations) creates the model.
			uri = monaco.Uri.from({ scheme: "file", path: "/" + path.replace(/\\/g, "/").replace(/^\/+/, "") });
		}
		out.push({
			uri,
			range: new monaco.Range(
				loc.range.start.line + 1,
				loc.range.start.character + 1,
				loc.range.end.line + 1,
				loc.range.end.character + 1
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

// ── document lifecycle for open C# files ──

const openDocuments = new Map(); // monaco uri string -> { client, version }

/**
 * Announce an opened C# document to the LSP server (textDocument/didOpen).
 * Call after the editor model holds the initial content.
 */
function lspDidOpen(monaco, model) {
	const lang = model.getLanguageId();
	if (lang !== "csharp" && lang !== "csharp.razor") return;
	const client = getLspClient();
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	if (openDocuments.has(uri)) return;
	openDocuments.set(uri, { client, version: 1 });
	client.notify("textDocument/didOpen", {
		textDocument: {
			uri,
			languageId: "csharp",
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
 * Drop a closed document — textDocument/didClose.
 */
function lspDidClose(monaco, model) {
	const uri = canonicalUri(modelPath(model) ?? model.uri.toString());
	if (!openDocuments.has(uri)) return;
	openDocuments.delete(uri);
	getLspClient().notify("textDocument/didClose", {
		textDocument: { uri }
	});
}

export {
	LspClient,
	getLspClient,
	setWorkspaceRoot,
	setFileLoader,
	getLspStatus,
	onLspStatus,
	installCSharpLsp,
	attachModelPath,
	modelPath,
	lspDidOpen,
	lspDidChange,
	lspDidSave,
	lspDidClose
};
