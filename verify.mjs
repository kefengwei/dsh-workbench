// Verify host-side plugin discovery for dsh-client-ui-monaco, mirroring
// dsh-client-modules resolveMeta + dsh-app-boot loader resolution.
const { createRequire } = require("module");
const fs = require("fs");
const path = require("path");

const profileDir = "C:/Users/kefengwei/.dsh/profiles/web";
const req = createRequire(path.join(profileDir, "package.json"));

// 1. loader can resolve the entry name from the profile anchor
const pkgPath = req.resolve("dsh-client-ui-monaco/package.json");
console.log("1. entry resolved:", pkgPath);

// 2. dsh.client declaration (client-modules resolveMeta logic)
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const dsh = pkg.dsh;
console.log("2. dsh.client:", JSON.stringify(dsh && dsh.client));
const clientRel = pkg.exports && pkg.exports["./client"];
console.log("3. exports[./client]:", JSON.stringify(clientRel));
const clientPath = path.join(path.dirname(pkgPath), clientRel.default);
console.log("4. client bundle exists:", fs.existsSync(clientPath));

// 3. client.js opens with __ModuleLoader__.load and the id matches the package name
const head = fs.readFileSync(clientPath, "utf8").slice(0, 120);
console.log("5. bundle head:", JSON.stringify(head));
console.log("6. id match:", head.includes("id:'dsh-client-ui-monaco'"));
