/**
 * Host half of dsh-workbench: registers /monaco-fs/* HTTP routes on the
 * web server so the browser file explorer can list, read, and write files,
 * plus the /monaco-lsp WebSocket bridge that connects the browser's C#
 * editor to a csharp-ls language server process.
 *
 * Routes (all JSON):
 *   GET  /monaco-fs/root?sessionId=<id>   -> { root, ok }
 *   GET  /monaco-fs/list?path=<abs>&sessionId=<id>
 *                                          -> { entries: [{name,path,kind}], ok }
 *   GET  /monaco-fs/read?path=<abs>&sessionId=<id> -> { text, size, mtimeMs, ok }
 *   POST /monaco-fs/write {path,text,sessionId}    -> { ok, mtimeMs }
 *   WS   /monaco-lsp                            -> JSON-RPC <-> csharp-ls stdio
 *
 * Errors: { ok: false, error } with the fitting status code.
 *
 * Security posture: every path is resolved and confined to the session
 * workspace root (session header cwd, or process.cwd() at boot when absent).
 * Reads/writes outside it are rejected with 403. Text files only; a size cap
 * protects the browser.
 */
import { readFile, writeFile, readdir, stat, realpath } from "node:fs/promises";
import { join, resolve, relative, sep, dirname, basename, isAbsolute } from "node:path";
import { spawn, execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { WebSocketServer } from "ws";
import { createRequire } from "node:module";

// node-pty is a native addon; load it lazily through the profile's hoisted
// node_modules (it is NOT bundled into this package).
const require = createRequire(import.meta.url);
const getPty = () => require("node-pty");

const MAX_READ_BYTES = 2 * 1024 * 1024; // 2 MiB preview cap
const MAX_WRITE_BYTES = 8 * 1024 * 1024; // 8 MiB save cap
const MAX_DIFF_BYTES = 4 * 1024 * 1024; // 4 MiB diff cap

/** Cordis services this host plugin needs. */
export const inject = ["webServer"];

function json(res, status, body) {
	// The client may have disconnected while a slow operation ran; writing to
	// a destroyed/ended response throws and must not escape the handler.
	if (res.destroyed || res.writableEnded) return;
	try {
		const payload = JSON.stringify(body);
		res.writeHead(status, {
			"content-type": "application/json; charset=utf-8",
			"content-length": Buffer.byteLength(payload),
			"cache-control": "no-store"
		});
		res.end(payload);
	} catch { /* response already gone */ }
}

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readBody(req) {
	return new Promise((resolveBody, rejectBody) => {
		const chunks = [];
		let size = 0;
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > MAX_WRITE_BYTES + 1024) {
				rejectBody(new Error("payload too large"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolveBody(Buffer.concat(chunks)));
		req.on("error", rejectBody);
	});
}

// ── git helpers ──

/**
 * Run one git command inside the workspace root. Path arguments are passed as
 * separate argv entries (never shell-interpolated), so spaces and special
 * characters in file names are safe. A hard timeout kills hung commands
 * (network push, credential prompts) so requests and child processes cannot
 * leak forever.
 */
function execGit(cwd, args) {
	return new Promise((resolvePromise, rejectPromise) => {
		let child = null;
		const timer = setTimeout(() => {
			// The timed-out git may still complete in the background (push
			// etc.) — note that in the error so callers don't assume a no-op.
			const err = new Error(`git ${args[0] ?? ""} timed out after 60s (may still have completed)`);
			err.code = "ETIMEDOUT";
			err.status = 500;
			rejectPromise(err);
			try { child?.kill(); } catch { /* already gone */ }
		}, 60000);
		child = execFile("git", args, { cwd, windowsHide: true, maxBuffer: MAX_DIFF_BYTES }, (error, stdout, stderr) => {
			clearTimeout(timer);
			if (error) {
				const err = new Error(stderr?.trim() || error.message || "git failed");
				err.code = error.code;
				rejectPromise(err);
				return;
			}
			resolvePromise(stdout);
		});
	});
}

/**
 * Parse `git status --porcelain=v1 -z` output into a compact list:
 * [{ path, index, worktree }] where index/worktree are the X/Y letters.
 *
 * With -z each entry is one NUL-terminated record of the form "XY path"
 * (rename/copy: "XY old" then "new" as a separate NUL record; the --branch
 * header is the first record "## branch..."). The XY letters and the path
 * live in the SAME record — never split fields across records.
 */
function parsePorcelainZ(output) {
	const parts = output.split("\0");
	const statuses = [];
	let branch = null;
	let ahead = 0;
	let behind = 0;
	let i = 0;
	if (parts[0]?.startsWith("## ")) {
		const head = parts[0].slice(3);
		branch = head.split("...")[0] || null;
		// trailing bracket: [ahead 1, behind 2]
		const m = /\[ahead (\d+)(?:, behind (\d+))?\]/.exec(head);
		if (m) {
			ahead = Number(m[1]) || 0;
			behind = Number(m[2]) || 0;
		}
		i = 1;
	}
	for (; i < parts.length; i++) {
		const record = parts[i];
		if (record.length === 0) continue;
		// "XY path" — two status letters, a space, then the path.
		const match = /^([ MADRCU?!]{2}) (.*)$/.exec(record);
		if (!match) {
			// Continuation record (rename/copy new path): attach to the
			// previous entry.
			if (statuses.length > 0) statuses[statuses.length - 1].path = record;
			continue;
		}
		const index = match[1][0];
		const worktree = match[1][1];
		statuses.push({ path: match[2], index, worktree });
	}
	return { branch, statuses, ahead, behind };
}

// ── terminal bridge ──

/**
 * Locate the preferred interactive shell. On Windows: PowerShell Core
 * (pwsh) first, then Windows PowerShell (powershell.exe), then cmd.
 * Elsewhere: $SHELL or /bin/bash.
 *
 * Returns an ABSOLUTE path — node-pty does not resolve PATH entries on
 * Windows, so a bare name like "pwsh" fails with "File not found".
 */
function resolveShell() {
	if (process.platform === "win32") {
		for (const candidate of ["pwsh", "powershell.exe"]) {
			try {
				const found = execFileSync("where", [candidate], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true, encoding: "utf8" })
					.split(/\r?\n/)[0]?.trim();
				if (found) return found;
			} catch {
				// not on PATH: try next
			}
		}
		return process.env.COMSPEC ?? "cmd.exe";
	}
	return process.env.SHELL ?? "/bin/bash";
}

/**
 * Bridge one WebSocket to one node-pty shell process. Wire protocol (JSON):
 *   client -> host: { type: "input", data } | { type: "resize", cols, rows }
 *   host -> client: { type: "output", data } | { type: "exit", code }
 */
function bridgeTerminal(ws, cwd) {
	let pty;
	try {
		pty = getPty();
	} catch (error) {
		try {
			ws.send(JSON.stringify({ type: "output", data: `\r\n[terminal unavailable: ${error.message}]\r\n` }));
		} catch { /* noop */ }
		try { ws.close(); } catch { /* noop */ }
		return;
	}
	const shell = resolveShell();
	let proc;
	try {
		proc = pty.spawn(shell, [], {
			name: "xterm-256color",
			cols: 80,
			rows: 24,
			cwd,
			env: process.env
		});
	} catch (error) {
		try {
			ws.send(JSON.stringify({ type: "output", data: `\r\n[terminal spawn failed: ${error.message}]\r\n` }));
		} catch { /* noop */ }
		try { ws.close(); } catch { /* noop */ }
		return;
	}
	// Explicitly move into the workspace: pty cwd can be flaky on Windows, and
	// the shell needs a moment to be ready before accepting input.
	try {
		const safeCwd = String(cwd).replace(/[^\w:/\\. -]/g, "");
		const command = process.platform === "win32"
			? `cd "${safeCwd}"\r`
			: `cd '${safeCwd}'\r`;
		const timer = setTimeout(() => {
			try { proc.write(command); } catch { /* noop */ }
		}, 400);
		proc.onExit(() => clearTimeout(timer));
	} catch { /* noop */ }
	proc.onData((data) => {
		try { ws.send(JSON.stringify({ type: "output", data })); } catch { /* noop */ }
	});
	proc.onExit(({ exitCode }) => {
		try { ws.send(JSON.stringify({ type: "exit", code: exitCode })); } catch { /* noop */ }
		try { ws.close(); } catch { /* noop */ }
	});
	proc.onError?.(() => {
		try { ws.send(JSON.stringify({ type: "output", data: "\r\n[pty process error]\r\n" })); } catch { /* noop */ }
	});
	ws.on("message", (data) => {
		let message;
		try {
			message = JSON.parse(data.toString("utf8"));
		} catch {
			return;
		}
		if (message.type === "input" && typeof message.data === "string") {
			if (message.data.length > 8192) return; // cap per-frame input
			try { proc.write(message.data); } catch { /* noop */ }
		} else if (message.type === "resize" && Number.isInteger(message.cols) && Number.isInteger(message.rows)) {
			if (message.cols < 2 || message.cols > 1000 || message.rows < 1 || message.rows > 500) return;
			try { proc.resize(message.cols, message.rows); } catch { /* noop */ }
		}
	});
	// Heartbeat: half-open sockets (sleep/resume, VPN flakiness) never fire
	// onclose; ping/pong detects them so the pty is reaped instead of leaking.
	let lastPong = Date.now();
	const pingTimer = setInterval(() => {
		if (Date.now() - lastPong > 60000) {
			try { ws.terminate(); } catch { /* noop */ }
			return;
		}
		try { ws.ping(); } catch { /* noop */ }
	}, 30000);
	ws.on("pong", () => { lastPong = Date.now(); });
	ws.on("close", () => {
		clearInterval(pingTimer);
		try { proc.kill(); } catch { /* noop */ }
	});
	ws.on("error", () => {
		clearInterval(pingTimer);
		try { proc.kill(); } catch { /* noop */ }
	});
}

// ── LSP stdio framing ──

/** Incremental parser for Content-Length framed LSP messages over stdio. */
function createFrameDecoder(onMessage) {
	let buffer = Buffer.alloc(0);
	return (chunk) => {
		buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
		for (;;) {
			const headerEnd = buffer.indexOf("\r\n\r\n");
			if (headerEnd === -1) return;
			const header = buffer.subarray(0, headerEnd).toString("utf8");
			const match = /Content-Length:\s*(\d+)/i.exec(header);
			if (!match) {
				buffer = Buffer.alloc(0);
				return;
			}
			const length = Number(match[1]);
			const bodyStart = headerEnd + 4;
			if (buffer.length < bodyStart + length) return;
			const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
			buffer = buffer.subarray(bodyStart + length);
			try {
				onMessage(JSON.parse(body));
			} catch {
				// malformed frame: drop
			}
		}
	};
}

/** Locate the csharp-ls executable (dotnet global tools dir, then PATH). */
function resolveCsharpLs() {
	const candidates = [];
	const home = process.env.USERPROFILE ?? process.env.HOME;
	if (home) {
		candidates.push(join(home, ".dotnet", "tools", process.platform === "win32" ? "csharp-ls.exe" : "csharp-ls"));
		candidates.push(join(home, ".dotnet", "tools", "csharp-ls"));
	}
	if (process.env.DOTNET_ROOT) {
		candidates.push(join(process.env.DOTNET_ROOT, "tools", process.platform === "win32" ? "csharp-ls.exe" : "csharp-ls"));
	}
	for (const candidate of candidates) if (existsSync(candidate)) return candidate;
	return "csharp-ls"; // fall back to PATH
}

/**
 * Locate the typescript-language-server entry. Prefers a local install
 * (profile node_modules / plugin workspace), else the global PATH binary.
 * Also pins an explicit `--tsserver-path` (local typescript first, then the
 * global npm root) — typescript-language-server only finds typescript via
 * its own module resolution, and native TypeScript 7 ships no tsserver.js,
 * so an explicit 5.x tree is required for the LSP to start.
 * Returns { cmd, args, shell? } for spawn(), or null when unavailable.
 */
function resolveTsServer() {
	let cli = null;
	try {
		// Local install: run its cli.mjs through the current Node runtime.
		const pkgPath = require.resolve("typescript-language-server/package.json");
		const entry = join(dirname(pkgPath), "lib", "cli.mjs");
		if (existsSync(entry)) cli = { cmd: process.execPath, args: [entry] };
	} catch {
		// not installed locally: fall through to PATH
	}
	if (!cli) {
		try {
			const which = process.platform === "win32" ? "where" : "which";
			const lines = execFileSync(which, ["typescript-language-server"], { encoding: "utf8" }).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
			// Windows `where` lists the extensionless npm shim first, which is
			// not executable — pick the first real binary (.cmd/.bat/.exe/…).
			const bin = lines.find((l) => /\.(cmd|bat|exe|ps1)$/i.test(l)) ?? lines[0];
			if (bin) cli = { cmd: bin, args: [], shell: /\.(cmd|bat)$/i.test(bin) };
		} catch {
			// not on PATH either
		}
	}
	if (!cli) return null;
	let tsserver = null;
	try {
		const pkg = require.resolve("typescript/package.json");
		const cand = join(dirname(pkg), "lib", "tsserver.js");
		if (existsSync(cand)) tsserver = cand;
	} catch {
		// no local typescript: try the global npm root
	}
	if (!tsserver) {
		try {
			const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
			const cand = join(globalRoot, "typescript", "lib", "tsserver.js");
			if (existsSync(cand)) tsserver = cand;
		} catch {
			// no global typescript either
		}
	}
	// typescript-language-server resolves tsserver via the TSSERVER_PATH env
	// var (there is no CLI flag for it in this version).
	if (tsserver) cli.env = { TSSERVER_PATH: tsserver };
	return cli;
}

/**
 * Bridge one browser WebSocket to one LSP server process. Browser messages
 * are bare JSON-RPC JSON; the bridge frames them for stdio and unframes
 * replies. `spec.args` is the FULL argv — each server has its own stdio
 * flag (csharp-ls runs stdio by default and REJECTS unknown flags like
 * --stdio; typescript-language-server requires --stdio).
 */
function bridgeLsp(ws, spec) {
	const proc = spawn(spec.cmd, spec.args, {
		stdio: ["pipe", "pipe", "pipe"],
		windowsHide: true,
		shell: spec.shell === true,
		env: { ...process.env, ...(spec.env ?? {}) }
	});
	let settled = false;
	// Drain stderr (never leave it unread: a full pipe blocks the server) and
	// keep the tail for diagnostics when the process dies unexpectedly.
	let stderrTail = "";
	proc.stderr.on("data", (chunk) => {
		stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
	});
	const close = (code) => {
		if (settled) return;
		settled = true;
		if (code !== void 0 && code !== 0) {
			console.error(`[dsh-workbench] LSP server exited (code ${code}). stderr tail:\n${stderrTail}`);
		}
		try { proc.kill(); } catch { /* already gone */ }
		try { ws.close(); } catch { /* already closed */ }
	};
	ws.on("message", (data) => {
		const text = data.toString("utf8");
		// Diagnostics: log the rootUri each client handshake actually sends,
		// so a "file:///" (drive-root) handshake is visible on the host side.
		if (text.includes('"initialize"')) {
			try {
				const parsed = JSON.parse(text);
				console.log(`[dsh-workbench] LSP initialize rootUri=${parsed.params?.rootUri ?? "(none)"}`);
			} catch { /* malformed frame: ignore */ }
		}
		const bytes = Buffer.byteLength(text, "utf8");
		proc.stdin.write(`Content-Length: ${bytes}\r\n\r\n${text}`);
	});
	// Heartbeat: half-open sockets (sleep/resume, VPN flakiness) never fire
	// onclose; ping/pong detects them so the LSP server process is reaped
	// instead of leaking (mirrors the terminal bridge).
	let lastPong = Date.now();
	const pingTimer = setInterval(() => {
		if (Date.now() - lastPong > 60000) {
			try { ws.terminate(); } catch { /* noop */ }
			return;
		}
		try { ws.ping(); } catch { /* noop */ }
	}, 30000);
	ws.on("pong", () => { lastPong = Date.now(); });
	ws.on("close", () => { clearInterval(pingTimer); close(); });
	ws.on("error", () => { clearInterval(pingTimer); close(); });
	proc.stdin.on("error", () => close());
	proc.stdout.on("error", () => close());
	const decode = createFrameDecoder((message) => {
		if (settled) return;
		try { ws.send(JSON.stringify(message)); } catch { close(); }
	});
	proc.stdout.on("data", decode);
	proc.on("error", (error) => {
		if (!settled) {
			// Surface WHY the server could not start (missing binary etc.)
			// so the client's status bar / logs show a real reason.
			try {
				ws.send(JSON.stringify({
					jsonrpc: "2.0",
					method: "window/showMessage",
					params: { type: 1, message: `[dsh-workbench] LSP server failed to start: ${error.message}` }
				}));
			} catch { /* noop */ }
		}
		close();
	});
	proc.on("exit", (code) => { clearInterval(pingTimer); close(code); });
}

export function apply(ctx) {
	const fallbackRoot = process.cwd();
	const sessions = ctx.get("sessions");

	/**
	 * Resolve the workspace root for a request. A supplied sessionId resolves
	 * to its header.cwd when the session is live; right after a dsh restart
	 * the session store may not have restored yet, so an unknown/absent
	 * session degrades to the boot cwd instead of failing the whole drawer
	 * (the Origin checks are the real attack surface gate). The FilesView
	 * re-requests /root whenever the session's cwd prop changes, so once the
	 * session restores the tree points at the real workspace again.
	 */
	function rootOf(sessionId) {
		if (typeof sessionId === "string" && sessionId.length > 0) {
			try {
				const session = sessions?.get(sessionId);
				if (session?.header?.cwd !== void 0) return session.header.cwd;
			} catch {
				// session store unavailable or session gone: fall through
			}
			ctx.logger?.warn?.(`[dsh-workbench] unknown session ${sessionId}, falling back to ${fallbackRoot}`);
		}
		return fallbackRoot;
	}

	/**
	 * Confine a client-supplied absolute path to the workspace root.
	 * Lexical resolve() alone is not enough: win32 relative() returns the
	 * absolute path verbatim for other drives (no ".." to catch), and
	 * symlinks can point outside the root. So we resolve symlinks on the
	 * deepest existing ancestor (then re-attach the missing tail) and compare
	 * the real path against the real root.
	 */
	async function confine(rawPath, workspaceRoot) {
		if (typeof rawPath !== "string" || rawPath.length === 0) {
			const err = new Error("path is required");
			err.status = 400;
			throw err;
		}
		if (rawPath.includes("\0")) {
			const err = new Error("path contains NUL");
			err.status = 400;
			throw err;
		}
		const candidate = resolve(workspaceRoot, rawPath);
		// Walk up until an existing ancestor is found and realpath it.
		const tail = [];
		let probe = candidate;
		let realBase = candidate;
		for (;;) {
			try {
				realBase = await realpath(probe);
				break;
			} catch {
				const parent = dirname(probe);
				if (parent === probe) break;
				tail.unshift(basename(probe));
				probe = parent;
			}
		}
		const realTarget = tail.length > 0 ? join(realBase, ...tail) : realBase;
		const realRoot = await realpath(workspaceRoot).catch(() => workspaceRoot);
		const rel = relative(realRoot, realTarget);
		if (isAbsolute(rel) || rel.startsWith(`..${sep}`) || rel === "..") {
			const err = new Error(`path escapes the workspace root: ${rawPath}`);
			err.status = 403;
			throw err;
		}
		return realTarget;
	}

	/** Same-origin check: the request's Origin must match the page's host. */
	function isTrustedOrigin(req) {
		const origin = req.headers.origin;
		if (typeof origin !== "string" || origin.length === 0) return false;
		const host = req.headers.host ?? "";
		try {
			const parsed = new URL(origin);
			return parsed.origin === `http://${host}` || parsed.origin === `https://${host}`;
		} catch {
			return false;
		}
	}

	// ── LSP WebSocket bridge ──
	const lspServer = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
	ctx.webServer.registerUpgrade({
		path: "/monaco-lsp",
		handler: (req, socket, head) => {
			if (!isTrustedOrigin(req)) {
				socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
				socket.destroy();
				return;
			}
			lspServer.handleUpgrade(req, socket, head, (ws) => {
				bridgeLsp(ws, { cmd: resolveCsharpLs(), args: [] });			});
		}
	});

	// ── TypeScript/JavaScript LSP bridge (typescript-language-server) ──
	const tsLspServer = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
	ctx.webServer.registerUpgrade({
		path: "/monaco-lsp-ts",
		handler: (req, socket, head) => {
			if (!isTrustedOrigin(req)) {
				socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
				socket.destroy();
				return;
			}
			const spec = resolveTsServer();
			if (!spec) {
				tsLspServer.handleUpgrade(req, socket, head, (ws) => {
					try {
						ws.send(JSON.stringify({ jsonrpc: "2.0", method: "window/showMessage", params: { type: 1, message: "[dsh-workbench] typescript-language-server not found — install with: npm i -g typescript-language-server typescript" } }));
					} catch { /* noop */ }
					try { ws.close(); } catch { /* noop */ }
				});
				return;
			}
			tsLspServer.handleUpgrade(req, socket, head, (ws) => {
				bridgeLsp(ws, { ...spec, args: [...spec.args, "--stdio"] });
			});
		}
	});

	// ── Terminal WebSocket bridge ──
	const termServer = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
	ctx.webServer.registerUpgrade({
		path: "/monaco-term",
		handler: (req, socket, head) => {
			if (!isTrustedOrigin(req)) {
				socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
				socket.destroy();
				return;
			}
			const url = new URL(req.url ?? "/", "http://monaco-term");
			const cwd = rootOf(url.searchParams.get("sessionId") ?? void 0);
			termServer.handleUpgrade(req, socket, head, (ws) => {
				bridgeTerminal(ws, cwd);
			});
		}
	});

	ctx.webServer.register({
		kind: "prefix",
		path: "/monaco-fs",
		handler: async (req, res) => {
			try {
				// CSRF guard: state-changing POSTs must come from the page
				// itself. GETs are lenient — same-origin GETs carry no Origin.
				if (req.method === "POST" && !isTrustedOrigin(req)) {
					json(res, 403, { ok: false, error: "forbidden origin" });
					return;
				}
				const url = new URL(req.url ?? "/", "http://monaco-fs");
				const route = url.pathname.slice("/monaco-fs".length);
				const workspaceRoot = rootOf(url.searchParams.get("sessionId") ?? void 0);

				if (route === "/root") {
					// `fallback: true` tells the client the session was not
					// resolvable (e.g. right after a dsh restart) — the client
					// then defers LSP initialization until a real root exists,
					// avoiding a rebuild (and visible LSP error) later.
					const sid = url.searchParams.get("sessionId") ?? "";
					let sessionRoot = void 0;
					if (sid && sessions !== void 0) {
						try {
							sessionRoot = sessions.get(sid)?.header?.cwd;
						} catch {
							// session store unavailable: treat as fallback
						}
					}
					json(res, 200, { ok: true, root: sessionRoot ?? fallbackRoot, fallback: sessionRoot === void 0 });
					return;
				}

				if (route === "/list" && req.method === "GET") {
					const target = await confine(url.searchParams.get("path") ?? workspaceRoot, workspaceRoot);
					const info = await stat(target);
					if (!info.isDirectory()) {
						json(res, 200, { ok: true, entries: [] });
						return;
					}
					const names = await readdir(target);
					const entries = [];
					for (const name of names) {
						if (name === ".git" || name === "node_modules" || name === ".dsh") continue;
						const full = join(target, name);
						try {
							const kind = (await stat(full)).isDirectory() ? "dir" : "file";
							entries.push({ name, path: full, kind });
						} catch {
							// unreadable entry: skip silently
						}
					}
					entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
					json(res, 200, { ok: true, entries });
					return;
				}

				if (route === "/search" && req.method === "GET") {
					const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
					const target = await confine(url.searchParams.get("path") ?? workspaceRoot, workspaceRoot);
					if (query.length === 0) {
						json(res, 200, { ok: true, results: [] });
						return;
					}
					const results = [];
					let dirsVisited = 0;
					let entriesScanned = 0;
					const MAX_DIRS = 3000;
					const MAX_SCAN = 20000;
					const MAX_RESULTS = 200;
					const SKIP_DIRS = new Set([".git", "node_modules", ".dsh", "bin", "obj", "dist", ".vs", ".idea", ".vscode", "artifacts"]);
					const walk = async (dir) => {
						if (results.length >= MAX_RESULTS || dirsVisited >= MAX_DIRS || entriesScanned >= MAX_SCAN) return;
						dirsVisited += 1;
						let names;
						try {
							names = await readdir(dir, { withFileTypes: true });
						} catch {
							return;
						}
						for (const entry of names) {
							if (entriesScanned >= MAX_SCAN || results.length >= MAX_RESULTS) return;
							entriesScanned += 1;
							const name = entry.name;
							if (entry.isDirectory()) {
								if (SKIP_DIRS.has(name)) continue;
								await walk(join(dir, name));
							} else if (entry.isFile() && name.toLowerCase().includes(query)) {
								results.push({ name, path: join(dir, name), kind: "file" });
							}
						}
					};
					await walk(target);
					json(res, 200, { ok: true, results, truncated: results.length >= MAX_RESULTS || entriesScanned >= MAX_SCAN || dirsVisited >= MAX_DIRS });
					return;
				}

				if (route === "/grep" && req.method === "GET") {
					// Content search across the workspace (VSCode-style find-in-files).
					// Query params: q, case(1|0), word(1|0), re(1|0), context=<n>,
					// exclude=<comma-separated globs>, include=<comma-separated globs>
					const rawQuery = url.searchParams.get("q") ?? "";
					const caseSensitive = url.searchParams.get("case") === "1";
					const wholeWord = url.searchParams.get("word") === "1";
					const useRegex = url.searchParams.get("re") === "1";
					const context = Math.min(Math.max(Number(url.searchParams.get("context") ?? 0) || 0, 0), 5);
					const excludeGlobs = (url.searchParams.get("exclude") ?? "").split(",").map((g) => g.trim()).filter(Boolean);
					const includeGlobs = (url.searchParams.get("include") ?? "").split(",").map((g) => g.trim()).filter(Boolean);
					const target = await confine(url.searchParams.get("path") ?? workspaceRoot, workspaceRoot);
					if (rawQuery.length === 0) {
						json(res, 200, { ok: true, files: [], truncated: false });
						return;
					}

					// Compile the matcher: regex mode or plain literal.
					let matcher;
					try {
						if (useRegex) {
							matcher = new RegExp(rawQuery, caseSensitive ? "" : "i");
						} else if (wholeWord) {
							matcher = new RegExp(`(^|[^\\w])(${escapeRegExp(rawQuery)})($|[^\\w])`, caseSensitive ? "" : "i");
						} else {
							matcher = null; // literal fast path below
						}
					} catch (error) {
						json(res, 400, { ok: false, error: `invalid regex: ${error.message}` });
						return;
					}
					const needle = caseSensitive ? rawQuery : rawQuery.toLowerCase();
					const needleLen = rawQuery.length;

					/** glob -> predicate over the relative path/name. */
					const globPred = (glob) => {
						if (glob.startsWith("!")) return (p) => false; // ignore negation for now
						if (glob.includes("*")) {
							const re = new RegExp("^" + glob.split("*").map(escapeRegExp).join(".*") + "$", "i");
							return (p) => re.test(p);
						}
						return (p) => p.toLowerCase() === glob.toLowerCase();
					};
					const excludes = excludeGlobs.map(globPred);
					const isExcluded = (relPath) => excludes.some((pred) => pred(relPath));
					const includes = includeGlobs.map(globPred);
					// Include list is empty = all files; otherwise only matching files.
					const isIncluded = (relPath) => includes.length === 0 || includes.some((pred) => pred(relPath));

					const files = [];
					let dirsVisited = 0;
					let filesScanned = 0;
					const MAX_DIRS = 3000;
					const MAX_FILES = 8000;
					const MAX_FILES_WITH_HITS = 200;
					const MAX_HITS_PER_FILE = 500;
					const MAX_HIT_BYTES = 64 * 1024; // only scan text files under 64 KiB
					const SKIP_DIRS = new Set([".git", "node_modules", ".dsh", "bin", "obj", "dist", ".vs", ".idea", ".vscode", "artifacts"]);

					const walk = async (dir, relDir) => {
						if (dirsVisited >= MAX_DIRS || files.length >= MAX_FILES_WITH_HITS) return;
						dirsVisited += 1;
						let names;
						try {
							names = await readdir(dir, { withFileTypes: true });
						} catch {
							return;
						}
						for (const entry of names) {
							if (files.length >= MAX_FILES_WITH_HITS) return;
							const name = entry.name;
							const rel = relDir ? `${relDir}/${name}` : name;
							if (entry.isDirectory()) {
								if (SKIP_DIRS.has(name) || isExcluded(rel)) continue;
								await walk(join(dir, name), rel);
							} else if (entry.isFile() && filesScanned < MAX_FILES) {
								if (isExcluded(rel) || !isIncluded(rel)) continue;
								filesScanned += 1;
								const full = join(dir, name);
								let info;
								try {
									info = await stat(full);
								} catch {
									continue;
								}
								if (!info.isFile() || info.size > MAX_HIT_BYTES || info.size === 0) continue;
								let text;
								try {
									text = await readFile(full, "utf8");
								} catch {
									continue; // binary or unreadable
								}
								if (text.includes("\u0000")) continue; // binary
								const lines = text.split(/\r?\n/);
								const hits = [];
								for (let i = 0; i < lines.length && hits.length < MAX_HITS_PER_FILE; i++) {
									const line = lines[i];
									// Collect matches with (start, length) on this line.
									const matches = [];
									if (matcher) {
										matcher.lastIndex = 0;
										let m;
										while ((m = matcher.exec(line)) !== null && matches.length < MAX_HITS_PER_FILE) {
											const fullMatch = m[0];
											let start = m.index;
											// wholeWord wrapper: m[1] is a leading non-word char.
											if (wholeWord && m[1] !== void 0) start += m[1].length;
											const len = wholeWord && m[2] !== void 0 ? m[2].length : fullMatch.length;
											if (len > 0) matches.push([start, len]);
											if (m.index === matcher.lastIndex) matcher.lastIndex += 1; // zero-length guard
										}
									} else {
										const hay = caseSensitive ? line : line.toLowerCase();
										let idx = hay.indexOf(needle);
										while (idx !== -1) {
											matches.push([idx, needleLen]);
											idx = hay.indexOf(needle, idx + needleLen);
										}
									}
									for (const [start, len] of matches) {
										hits.push({ line: i + 1, column: start, length: len, text: line });
									}
								}
								if (hits.length > 0) {
									let contextLines;
									if (context > 0) {
										// Only the rows around the hit lines (before/after context).
										contextLines = [];
										const hitLines = new Set(hits.map((h) => h.line));
										const first = Math.max(1, hits[0].line - context);
										const last = Math.min(lines.length, hits[hits.length - 1].line + context);
										for (let k = first; k <= last; k++) {
											const isHit = hitLines.has(k);
											contextLines.push({ line: k, text: lines[k - 1], hit: isHit });
										}
									}
									files.push({ path: full, hits, ...contextLines !== void 0 ? { contextLines } : {} });
								}
							}
						}
					};
					await walk(target, "");
					json(res, 200, {
						ok: true,
						files,
						truncated: files.length >= MAX_FILES_WITH_HITS || filesScanned >= MAX_FILES || dirsVisited >= MAX_DIRS
					});
					return;
				}

				if (route === "/read" && req.method === "GET") {
					const target = await confine(url.searchParams.get("path") ?? "", workspaceRoot);
					const info = await stat(target);
					if (info.isDirectory()) {
						json(res, 400, { ok: false, error: "is a directory" });
						return;
					}
					if (info.size > MAX_READ_BYTES) {
						json(res, 413, { ok: false, error: `file exceeds ${MAX_READ_BYTES} bytes` });
						return;
					}
					const text = await readFile(target, "utf8");
					json(res, 200, { ok: true, text, size: info.size, mtimeMs: info.mtimeMs });
					return;
				}

				if (route === "/write" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.path !== "string" || typeof body.text !== "string") {
						json(res, 400, { ok: false, error: "path and text are required" });
						return;
					}
					if (Buffer.byteLength(body.text, "utf8") > MAX_WRITE_BYTES) {
						json(res, 413, { ok: false, error: `text exceeds ${MAX_WRITE_BYTES} bytes` });
						return;
					}
					const writeRoot = rootOf(body.sessionId);
					const target = await confine(body.path, writeRoot);
					await writeFile(target, body.text, "utf8");
					const info = await stat(target);
					json(res, 200, { ok: true, mtimeMs: info.mtimeMs });
					return;
				}

				json(res, 404, { ok: false, error: `unknown route ${route}` });
			} catch (error) {
				// Map OS-level errors to proper client status codes instead of
				// a blanket 500: missing files (404), permission (403), and
				// oversized inputs (413) are all normal user scenarios.
				const code = error?.code;
				const status = error?.status
					?? (code === "ENOENT" || code === "ENOTDIR" ? 404
						: code === "EACCES" || code === "EPERM" ? 403
							: code === "ENAMETOOLONG" || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? 413
								: 500);
				const message = error instanceof Error ? error.message : String(error);
				if (status === 500) ctx.logger?.error(`[dsh-workbench] ${message}`);
				json(res, status, { ok: false, error: message });
			}
		}
	});

	// ── Git routes: status / diff / stage / unstage / commit ──
	ctx.webServer.register({
		kind: "prefix",
		path: "/monaco-git",
		handler: async (req, res) => {
			try {
				// CSRF guard (see /monaco-fs): all git mutations are POSTs.
				if (req.method === "POST" && !isTrustedOrigin(req)) {
					json(res, 403, { ok: false, error: "forbidden origin" });
					return;
				}
				const url = new URL(req.url ?? "/", "http://monaco-git");
				const route = url.pathname.slice("/monaco-git".length);
				const workspaceRoot = rootOf(url.searchParams.get("sessionId") ?? void 0);

				/** Git-path argument relative to the workspace root (forward slashes). */
				const gitPath = async (raw) => {
					const absolute = await confine(raw, workspaceRoot);
					return relative(workspaceRoot, absolute).split(sep).join("/");
				};

				if (route === "/status" && req.method === "GET") {
					try {
						const out = await execGit(workspaceRoot, ["status", "--porcelain=v1", "-z", "--branch"]);
						const { branch, statuses, ahead, behind } = parsePorcelainZ(out);
						json(res, 200, { ok: true, branch, statuses, ahead, behind });
					} catch (error) {
						// Not a git repo: report it as such, not a 500.
						if (error.code === 128) {
							json(res, 200, { ok: true, branch: null, statuses: [], notRepo: true });
							return;
						}
						throw error;
					}
					return;
				}

				if (route === "/diff" && req.method === "GET") {
					const rel = await gitPath(url.searchParams.get("path") ?? "");
					const cached = url.searchParams.get("cached") === "1";
					const args = ["diff", "--no-color", "--", rel];
					if (cached) args.splice(1, 0, "--cached");
					const out = await execGit(workspaceRoot, args);
					json(res, 200, { ok: true, diff: out });
					return;
				}

				if (route === "/stage" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					const rel = await gitPath(body.path);
					await execGit(workspaceRoot, ["add", "--", rel]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/unstage" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					const rel = await gitPath(body.path);
					await execGit(workspaceRoot, ["restore", "--staged", "--", rel]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/commit" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.message !== "string" || body.message.trim().length === 0) {
						json(res, 400, { ok: false, error: "commit message is required" });
						return;
					}
					await execGit(workspaceRoot, ["commit", "-m", body.message.trim()]);
					json(res, 200, { ok: true });
					return;
				}

				// ── VSCode-style source control actions ──

				if (route === "/discard" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					const rel = await gitPath(body.path);
					await execGit(workspaceRoot, ["restore", "--worktree", "--", rel]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/stage-all" && req.method === "POST") {
					await execGit(workspaceRoot, ["add", "-A"]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/discard-all" && req.method === "POST") {
					// Discard every worktree change (keeps staged content staged).
					await execGit(workspaceRoot, ["restore", "--worktree", "."]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/unstage-all" && req.method === "POST") {
					await execGit(workspaceRoot, ["restore", "--staged", "."]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/pull" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					const args = ["pull"];
					if (body.rebase === true) args.push("--rebase");
					await execGit(workspaceRoot, args);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/push" && req.method === "POST") {
					await execGit(workspaceRoot, ["push"]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/sync" && req.method === "POST") {
					// VSCode "Sync Changes": pull (rebase) then push.
					try {
						await execGit(workspaceRoot, ["pull", "--rebase"]);
					} catch (error) {
						// No upstream or nothing to pull: ignore pull failures, still push.
					}
					await execGit(workspaceRoot, ["push"]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/commit-push" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.message !== "string" || body.message.trim().length === 0) {
						json(res, 400, { ok: false, error: "commit message is required" });
						return;
					}
					await execGit(workspaceRoot, ["commit", "-m", body.message.trim()]);
					await execGit(workspaceRoot, ["push"]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/commit-sync" && req.method === "POST") {
					// VSCode "Commit Sync": commit, then pull (rebase) and push.
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.message !== "string" || body.message.trim().length === 0) {
						json(res, 400, { ok: false, error: "commit message is required" });
						return;
					}
					await execGit(workspaceRoot, ["commit", "-m", body.message.trim()]);
					try {
						await execGit(workspaceRoot, ["pull", "--rebase"]);
					} catch (error) {
						// No upstream or nothing to pull: ignore pull failures, still push.
					}
					await execGit(workspaceRoot, ["push"]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/branches" && req.method === "GET") {
					const out = await execGit(workspaceRoot, ["branch", "--no-color", "-vv"]);
					const branches = out.split(/\r?\n/).filter(Boolean).map((line) => {
						const current = line.startsWith("*");
						const text = current ? line.slice(1).trim() : line.trim();
						const [name] = text.split(/\s+/);
						return { name, current };
					});
					json(res, 200, { ok: true, branches });
					return;
				}

				if (route === "/checkout" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.branch !== "string" || body.branch.trim().length === 0) {
						json(res, 400, { ok: false, error: "branch is required" });
						return;
					}
					await execGit(workspaceRoot, ["checkout", body.branch.trim()]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/branch-create" && req.method === "POST") {
					const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
					if (typeof body.name !== "string" || body.name.trim().length === 0) {
						json(res, 400, { ok: false, error: "branch name is required" });
						return;
					}
					await execGit(workspaceRoot, ["checkout", "-b", body.name.trim()]);
					json(res, 200, { ok: true });
					return;
				}

				if (route === "/log" && req.method === "GET") {
					const out = await execGit(workspaceRoot, ["log", "--oneline", "-n", "20", "--no-color"]);
					const commits = out.split(/\r?\n/).filter(Boolean).map((line) => {
						const [hash, ...rest] = line.split(/\s+/);
						return { hash, subject: rest.join(" ") };
					});
					json(res, 200, { ok: true, commits });
					return;
				}

				if (route === "/log-files" && req.method === "GET") {
					const hash = url.searchParams.get("hash") ?? "";
					if (!/^[0-9a-fA-F]{4,40}$/.test(hash)) {
						json(res, 400, { ok: false, error: "invalid hash" });
						return;
					}
					const out = await execGit(workspaceRoot, ["diff-tree", "--no-commit-id", "--name-status", "-r", "--no-color", hash]);
					const files = out.split(/\r?\n/).filter(Boolean).map((line) => {
						const parts = line.split("\t");
						const status = parts[0] ?? "";
						const renamed = status.startsWith("R") && parts.length >= 3;
						return { status: status[0] ?? status, path: parts[parts.length - 1] ?? "", oldPath: renamed ? parts[1] : void 0 };
					});
					json(res, 200, { ok: true, files });
					return;
				}

				if (route === "/commit-diff" && req.method === "GET") {
					const hash = url.searchParams.get("hash") ?? "";
					const raw = url.searchParams.get("path") ?? "";
					if (!/^[0-9a-fA-F]{4,40}$/.test(hash)) {
						json(res, 400, { ok: false, error: "invalid hash" });
						return;
					}
					if (!raw) {
						json(res, 400, { ok: false, error: "path is required" });
						return;
					}
					const rel = await gitPath(raw);
					const out = await execGit(workspaceRoot, ["show", "--format=", "--no-color", hash, "--", rel]);
					json(res, 200, { ok: true, diff: out });
					return;
				}

				if (route === "/show-file" && req.method === "GET") {
					// Raw file content at a revision: "HEAD", ":0" (index), "<hash>",
					// "<hash>^" (parent). Missing path/rev means "new file" → empty text.
					const rev = url.searchParams.get("rev") ?? "";
					const raw = url.searchParams.get("path") ?? "";
					if (!raw) {
						json(res, 400, { ok: false, error: "path is required" });
						return;
					}
					if (rev && !/^(HEAD|:[0-3]?|[0-9a-fA-F]{4,40}\^?)$/.test(rev)) {
						json(res, 400, { ok: false, error: "invalid rev" });
						return;
					}
					const rel = await gitPath(raw);
					try {
						const out = await execGit(workspaceRoot, ["show", `${rev}:${rel}`]);
						json(res, 200, { ok: true, text: out });
					} catch (error) {
						if (error.code === 128) {
							json(res, 200, { ok: true, text: "" });
							return;
						}
						throw error;
					}
					return;
				}

				json(res, 404, { ok: false, error: `unknown git route ${route}` });
			} catch (error) {
				// OS-level error mapping (see /monaco-fs): 404/403/413 instead
				// of a blanket 500 for normal user scenarios.
				const code = error?.code;
				const status = error?.status
					?? (code === "ENOENT" || code === "ENOTDIR" ? 404
						: code === "EACCES" || code === "EPERM" ? 403
							: code === "ENAMETOOLONG" || code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? 413
								: 500);
				const message = error instanceof Error ? error.message : String(error);
				if (status === 500) ctx.logger?.error(`[dsh-workbench] ${message}`);
				json(res, status, { ok: false, error: message });
			}
		}
	});
}
