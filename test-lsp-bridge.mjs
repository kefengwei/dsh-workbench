// Test the LSP bridge framing logic in isolation: spawn csharp-ls, feed an
// initialize request through the same frame codec the host bridge uses, and
// confirm a well-formed response comes back.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function createFrameDecoder(onMessage) {
	let buffer = Buffer.alloc(0);
	return (chunk) => {
		buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
		for (;;) {
			const headerEnd = buffer.indexOf("\r\n\r\n");
			if (headerEnd === -1) return;
			const header = buffer.subarray(0, headerEnd).toString("utf8");
			const match = /Content-Length:\s*(\d+)/i.exec(header);
			if (!match) { buffer = Buffer.alloc(0); return; }
			const length = Number(match[1]);
			const bodyStart = headerEnd + 4;
			if (buffer.length < bodyStart + length) return;
			const body = buffer.subarray(bodyStart, bodyStart + length).toString("utf8");
			buffer = buffer.subarray(bodyStart + length);
			try { onMessage(JSON.parse(body)); } catch { /* drop */ }
		}
	};
}

function resolveCsharpLs() {
	const home = process.env.USERPROFILE ?? process.env.HOME;
	const candidates = [];
	if (home) {
		candidates.push(join(home, ".dotnet", "tools", process.platform === "win32" ? "csharp-ls.exe" : "csharp-ls"));
		candidates.push(join(home, ".dotnet", "tools", "csharp-ls"));
	}
	for (const c of candidates) if (existsSync(c)) return c;
	return "csharp-ls";
}

const proc = spawn(resolveCsharpLs(), [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
const decode = createFrameDecoder((message) => {
	if (message.id === 1) {
		console.log("initialize response received:");
		console.log("  serverInfo:", JSON.stringify(message.result?.serverInfo));
		console.log("  capabilities keys:", Object.keys(message.result?.capabilities ?? {}).join(", "));
		// now ask for a textDocument request against a scratch doc? skip: initialize is enough.
		proc.kill();
		process.exit(0);
	}
});
proc.stdout.on("data", decode);
proc.stderr.on("data", (d) => process.stderr.write(`[csharp-ls] ${d}`));
proc.on("exit", (code) => {
	console.log("csharp-ls exited:", code);
	process.exit(code ?? 1);
});

const init = JSON.stringify({
	jsonrpc: "2.0",
	id: 1,
	method: "initialize",
	params: {
		processId: null,
		rootUri: "file:///G:/Github/DoriDori.Backend",
		capabilities: {},
		workspaceFolders: [{ uri: "file:///G:/Github/DoriDori.Backend", name: "DoriDori.Backend" }]
	}
});
const bytes = Buffer.byteLength(init, "utf8");
proc.stdin.write(`Content-Length: ${bytes}\r\n\r\n${init}`);

setTimeout(() => {
	console.log("TIMEOUT: no initialize response in 20s");
	proc.kill();
	process.exit(1);
}, 20000);
