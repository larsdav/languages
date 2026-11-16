// Starts `wrangler dev` with test settings, runs the browser test, stops the server.
import { spawn } from "node:child_process";
import { writeFileSync, existsSync, readFileSync } from "node:fs";

const vars = "DEV_USER=e2e@localhost\nACCESS_EMAILS=e2e@localhost\nSTT_MOCK=Quiero dos tacos\nCHAT_MOCK=1\n";
const prev = existsSync(".dev.vars") ? readFileSync(".dev.vars", "utf8") : null;
writeFileSync(".dev.vars", vars);
// Own process group, so stopping it also stops wrangler's workerd children.
const server = spawn("node_modules/.bin/wrangler", ["dev", "--port", "8787", "--local", "--test-scheduled", "--persist-to", `.wrangler/e2e-${Date.now()}`], { stdio: "ignore", detached: true });
const restore = () => {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {}
  if (prev === null) writeFileSync(".dev.vars", "");
  else writeFileSync(".dev.vars", prev);
};
try {
  try {
    await fetch("http://localhost:8787/");
    throw new Error("Something is already running on port 8787; stop it first.");
  } catch (e) {
    if (e.message.startsWith("Something")) throw e;
  }
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch("http://localhost:8787/api/me")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  const code = await new Promise((resolve) => spawn("node", ["test/e2e/app.e2e.cjs"], { stdio: "inherit" }).on("exit", resolve));
  const nightly = await fetch("http://localhost:8787/__scheduled?cron=0+*+*+*+*");
  console.log("nightly job:", nightly.status);
  restore();
  process.exit(code);
} catch (e) {
  restore();
  throw e;
}
