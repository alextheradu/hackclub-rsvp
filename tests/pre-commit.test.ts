import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const HOOK = resolve(__dirname, "../scripts/pre-commit");
const SECRET = "not-a-real-secret-0123456789";
let repo: string;

// Without the GIT_* variables git sets while it runs a hook, which would
// point these commands at this repository.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
) as NodeJS.ProcessEnv;

function check(file: string, content: string | Buffer) {
  writeFileSync(join(repo, file), content);
  execFileSync("git", ["add", "-A"], { cwd: repo, env });
  return spawnSync("sh", [HOOK], { cwd: repo, env, encoding: "utf8" });
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "pre-commit-"));
  execFileSync("git", ["init", "-q"], { cwd: repo, env });
  writeFileSync(join(repo, ".gitignore"), ".env\n");
  writeFileSync(
    join(repo, ".env"),
    `DATABASE_URL=postgres://rsvp:rsvp@localhost:5435/rsvp\nROOT_DOMAIN=hackclub.rsvp\nEMPTY_TOKEN=\nSESSION_SECRET="${SECRET}"\n`,
  );
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

it("lets ordinary files through, .env's harmless values included", () => {
  const result = check(
    "README.md",
    "hackclub.rsvp uses postgres://rsvp:rsvp@localhost:5435/rsvp\n",
  );
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

it("blocks a copy of a value from .env, even inside a binary file", () => {
  const result = check(
    "state.db",
    Buffer.concat([Buffer.from([0, 1, 255, 0]), Buffer.from(SECRET)]),
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("state.db");
  expect(result.stderr).not.toContain(SECRET);
});

it("blocks a Slack token or private key that isn't in .env", () => {
  // Split so this file doesn't trip the hook itself.
  const token = "xoxb" + "-000000000000-abcdefghijkl";
  expect(check("notes.txt", token).status).toBe(1);
  const pem = "-----BEGIN RSA " + "PRIVATE KEY-----";
  expect(check("notes.txt", pem).status).toBe(1);
});

it("reads values with spaces, and files without a last newline", () => {
  writeFileSync(join(repo, ".gitignore"), ".env\n.env.local\n");
  writeFileSync(join(repo, ".env"), "SMTP_PASS='abcd efgh ijkl'\nCF_TOKEN=lastlinetoken");
  writeFileSync(join(repo, ".env.local"), "API_KEY=firstlinekey # a note\n");
  for (const value of ["abcd efgh ijkl", "lastlinetoken", "firstlinekey"])
    expect(check("notes.txt", `x ${value} y`).status, value).toBe(1);
  expect(check("notes.txt", "a note").status).toBe(0);
});
