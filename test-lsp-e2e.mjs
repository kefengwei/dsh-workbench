// E2E test: didOpen a real C# file through the /monaco-lsp bridge, then ask
// for a definition at a known symbol position.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const WebSocket = require("C:/Users/kefengwei/.dsh/profiles/node_modules/ws");

const FILE = "G:/Github/DoriDori.Backend/packages_src/AppStoreServerApi/AppleAppstoreClient.cs";
const URI = "file:///G:/Github/DoriDori.Backend/packages_src/AppStoreServerApi/AppleAppstoreClient.cs";

const ws = new WebSocket("ws://127.0.0.1:3080/monaco-lsp");
let nextId = 1;
const pending = new Map();
const timer = setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, 90000);

function send(method, params) {
	const id = nextId++;
	pending.set(id, { method });
	ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
}

/** Notifications carry no id — LSP servers reject id-bearing notifications. */
function notify(method, params) {
	ws.send(JSON.stringify({ jsonrpc: "2.0", method, params }));
}

// Find a method-name line to probe (first occurrence of "public" is a safe bet).
const text = readFileSync(FILE, "utf8");
const lines = text.split("\n");
let probe = null;
for (let i = 0; i < Math.min(lines.length, 200); i++) {
	const m = /(?:public|private|internal)\s+[\w<>\[\],\s]+\s+(\w+)\s*\(/.exec(lines[i]);
	if (m) {
		probe = { line: i, character: lines[i].indexOf(m[1]), name: m[1] };
		break;
	}
}
console.log("probe:", JSON.stringify(probe));

ws.on("open", () => {
	const root = "file:///G:/Github/DoriDori.Backend";
	send("initialize", {
		processId: null,
		rootUri: root,
		capabilities: {},
		workspaceFolders: [{ uri: root, name: "w" }]
	});
});

ws.on("message", (data) => {
	const msg = JSON.parse(data.toString());
	if (msg.id !== void 0) {
		const p = pending.get(msg.id);
		pending.delete(msg.id);
		console.log(`resp id=${msg.id} method=${p?.method} error=${msg.error?.message ?? "none"}`);
		if (p?.method === "initialize") {
			notify("initialized", {});
			notify("textDocument/didOpen", {
				textDocument: { uri: URI, languageId: "csharp", version: 1, text }
			});
			console.log("didOpen sent, text length:", text.length);
			// csharp-ls needs time to load the project; probe later.
			setTimeout(() => {
				if (!probe) { console.log("no probe found"); process.exit(1); }
				send("textDocument/definition", {
					textDocument: { uri: URI },
					position: { line: probe.line, character: probe.character }
				});
			}, 15000);
		} else if (p?.method === "textDocument/definition") {
			console.log("definition result:", JSON.stringify(msg.result)?.slice(0, 400));
			clearTimeout(timer);
			ws.close();
			process.exit(0);
		}
	} else if (msg.method === "window/logMessage") {
		console.log("server log:", msg.params?.message?.slice(0, 120));
	}
});

ws.on("error", (e) => { console.log("WS ERROR", e.message); process.exit(1); });
