import fs from "node:fs";
import path from "node:path";

const outDir = path.resolve(process.cwd(), "apps", "web", "out", "_next", "static", "chunks");
if (!fs.existsSync(outDir)) {
  console.error(`[verify-static-bundle] Missing static chunks directory: ${outDir}`);
  process.exit(1);
}

const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".js")) files.push(full);
  }
}
walk(outDir);

let hasGateway = false;
let hasCopilotApi = false;
for (const file of files) {
  const txt = fs.readFileSync(file, "utf8");
  if (txt.includes("cadence-gateway.onrender.com")) hasGateway = true;
  if (txt.includes("linkedin-auto-api-9p2y.onrender.com")) hasCopilotApi = true;
}

if (!hasGateway || !hasCopilotApi) {
  console.error(
    `[verify-static-bundle] Static bundle check FAILED: hasGateway=${hasGateway}, hasCopilotApi=${hasCopilotApi}`
  );
  process.exit(1);
}

console.log(
  `[verify-static-bundle] OK (${files.length} JS chunks verified: cadence-gateway.onrender.com & linkedin-auto-api-9p2y.onrender.com present)`
);
