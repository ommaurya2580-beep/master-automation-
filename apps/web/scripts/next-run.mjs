import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const mode = process.argv[2] || "dev";
const cwd = process.cwd();
const isWindows = process.platform === "win32";
const wasmDir = path.join(cwd, "node_modules", "@next", "swc-wasm-nodejs");

const env = { ...process.env };
if (isWindows && fs.existsSync(wasmDir) && !env.NEXT_TEST_WASM_DIR) {
  env.NEXT_TEST_WASM_DIR = wasmDir;
}

const nextBin = path.join(cwd, "node_modules", "next", "dist", "bin", "next");
const useWebpack = isWindows;
const args =
  mode === "build"
    ? useWebpack
      ? [nextBin, "build", "--webpack"]
      : [nextBin, "build"]
    : mode === "start"
      ? [nextBin, "start"]
      : useWebpack
        ? [nextBin, "dev", "--webpack"]
        : [nextBin, "dev"];

const child = spawn(process.execPath, args, {
  cwd,
  env,
  stdio: "inherit",
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
