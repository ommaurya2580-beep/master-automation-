import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const mode = process.argv[2] || "dev";
const cwd = process.cwd();
const wasmDir = path.join(cwd, "node_modules", "@next", "swc-wasm-nodejs");

const env = { ...process.env };
if (fs.existsSync(wasmDir) && !env.NEXT_TEST_WASM_DIR) {
  env.NEXT_TEST_WASM_DIR = wasmDir;
}

const nextBin = path.join(cwd, "node_modules", "next", "dist", "bin", "next");
const args =
  mode === "build"
    ? [nextBin, "build", "--webpack"]
    : mode === "start"
      ? [nextBin, "start"]
      : [nextBin, "dev", "--webpack"];

const child = spawn(process.execPath, args, {
  cwd,
  env,
  stdio: "inherit",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
