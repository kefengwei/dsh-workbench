// Build the client bundle in the exact factory shape the dsh module table
// expects: window.__ModuleLoader__.load({ id, factory: (require) => {...} })
// and copy the host half (src/index.js) into lib/.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

const BANNER = `window.__ModuleLoader__.load({id:'@kefengwei/dsh-workbench',factory:(require)=>{var module={exports:{}};var exports=module.exports;`;
const FOOTER = `return module.exports;}});`;

const shared = {
	entryPoints: ["src/client.js"],
	bundle: true,
	format: "cjs",
	platform: "browser",
	target: ["es2020"],
	outfile: "lib/client.js",
	external: ["react", "react/jsx-runtime", "@deepseek-ai/*"],
	banner: { js: BANNER },
	footer: { js: FOOTER },
	sourcemap: true,
	logLevel: "info"
};

await mkdir("lib", { recursive: true });
await copyFile("src/index.js", "lib/index.js");

const watch = process.argv.includes("--watch");
if (watch) {
	const ctx = await build({ ...shared, watch: true });
	console.log("watching src/client.js …");
} else {
	await build(shared);
	console.log("built lib/client.js + lib/index.js");
}
