import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.OOB_DATA_DIR || path.join(here, "bridge", "data");
const port = Number(process.env.OOB_PORT || 8787);
const codeFile = path.join(dataDir, "pair-code.txt");

let code = "";
try {
  code = fs.readFileSync(codeFile, "utf8").trim();
} catch {
  code = "";
}

const urls = [`http://localhost:${port}`];
for (const list of Object.values(os.networkInterfaces())) {
  for (const net of list || []) {
    if (net.family !== "IPv4" || net.internal) continue;
    if (net.address.startsWith("169.254.")) continue;
    urls.push(`http://${net.address}:${port}`);
  }
}

console.log("");
console.log("  OOBLITERATED REMOTE");
console.log("  -------------------");
if (code) {
  console.log(`  Codigo de pareamento: ${code.replace(/^(.{4})(?=.)/, "$1-")}`);
} else {
  console.log("  Codigo de pareamento: (ainda nao gerado - inicie a ponte com start-remote.cmd)");
}
console.log("  Abra no Chrome do celular (mesma rede Wi-Fi):");
for (const url of urls) console.log(`    ${url}`);
console.log("");
console.log("  Se o codigo tiver expirado, ele e renovado a cada pareamento.");
console.log("");
