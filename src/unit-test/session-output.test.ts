import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readSessionOutputChunk,
  redactOutputText,
  validateSafeOutputPath,
} from "../p2p/session-output";

const tempDirs: string[] = [];

function mkTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("Session output providers (Claude / Codex / T-Coder) & safety guards", () => {
  test("redactOutputText masks API keys, Bearer tokens, and private keys", () => {
    const res = redactOutputText(
      "token=sk-1234567890abcdefghijklmnop Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
    );
    expect(res.redacted).toBe(true);
    expect(res.text).not.toContain("sk-1234567890");
    expect(res.text).not.toContain("eyJhbGci");
    expect(res.text).toContain("[REDACTED]");
  });

  test("validateSafeOutputPath rejects symlinks, out-of-root paths, and credential filenames", () => {
    const root = mkTemp("abg-out-root-");
    const outside = mkTemp("abg-out-ext-");
    const safeFile = join(root, "session.jsonl");
    const credFile = join(root, "auth.json");
    const extFile = join(outside, "secret.jsonl");
    const linkFile = join(root, "evil-link.jsonl");

    writeFileSync(safeFile, "{}\n");
    writeFileSync(credFile, "{}\n");
    writeFileSync(extFile, "{}\n");
    symlinkSync(extFile, linkFile);

    expect(validateSafeOutputPath(safeFile, [root])).toBeTruthy();
    expect(validateSafeOutputPath(credFile, [root])).toBeNull();
    expect(validateSafeOutputPath(extFile, [root])).toBeNull();
    expect(validateSafeOutputPath(linkFile, [root])).toBeNull();
  });

  test("Claude JSONL incremental read handles partial trailing lines, truncation reset, and thinking/tool/text parsing", () => {
    const dir = mkTemp("abg-claude-out-");
    const f = join(dir, "sess.jsonl");
    writeFileSync(
      f,
      [
        JSON.stringify({ type: "user", timestamp: "2026-12-23T01:00:00Z", message: { content: "帮我检查测试" } }),
        JSON.stringify({
          type: "assistant",
          timestamp: "2026-12-23T01:00:02Z",
          message: {
            content: [
              { type: "thinking", thinking: "先查看测试文件列表" },
              { type: "tool_use", name: "Bash", input: { command: "bun test" } },
              { type: "text", text: "正在运行单元测试。" },
            ],
          },
        }),
      ].join("\n") + "\n",
    );

    const c1 = readSessionOutputChunk({ filePath: f, source: "claude" });
    expect(c1.ok).toBe(true);
    expect(c1.events.map((e) => e.kind)).toEqual(["user", "thinking", "tool_call", "text"]);
    expect(c1.events[2]?.tool).toBe("Bash");

    // Append a partial trailing line (no newline yet) -> MUST NOT fail or advance past partial line
    appendFileSync(f, '{"type":"system","subtype":"turn_dur');
    const c2 = readSessionOutputChunk({ filePath: f, source: "claude", cursor: c1.cursor });
    expect(c2.ok).toBe(true);
    expect(c2.events.length).toBe(0);

    // Finish the line with newline -> MUST parse cleanly!
    appendFileSync(f, 'ation","durationMs":3400}\n');
    const c3 = readSessionOutputChunk({ filePath: f, source: "claude", cursor: c2.cursor });
    expect(c3.ok).toBe(true);
    expect(c3.events.length).toBe(1);
    expect(c3.events[0]?.kind).toBe("turn_end");
    expect(c3.events[0]?.durationMs).toBe(3400);

    // Truncate file -> MUST return reset: true and re-read fresh content
    writeFileSync(
      f,
      JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "重启后的新回复" }] } }) + "\n",
    );
    const c4 = readSessionOutputChunk({ filePath: f, source: "claude", cursor: c3.cursor });
    expect(c4.ok).toBe(true);
    expect(c4.reset).toBe(true);
    expect(c4.events[0]?.text).toBe("重启后的新回复");
  });

  test("Codex rollout skips >64KB screenshot lines while parsing tool calls, messages, and task_complete", () => {
    const dir = mkTemp("abg-codex-out-");
    const f = join(dir, "rollout.jsonl");
    const hugeScreenshot = JSON.stringify({
      type: "response_item",
      payload: { type: "computer_call_output", output: "data:image/png;base64," + "A".repeat(70_000) },
    });
    writeFileSync(
      f,
      [
        JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: '{"cmd":"ls"}' } }),
        hugeScreenshot,
        JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "所有检查已通过。" } }),
        JSON.stringify({ type: "event_msg", payload: { type: "task_complete" } }),
      ].join("\n") + "\n",
    );

    const res = readSessionOutputChunk({ filePath: f, source: "codex" });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.kind)).toEqual(["tool_call", "text", "turn_end"]);
    expect(res.events[1]?.text).toBe("所有检查已通过。");
  });

  test("T-Coder ndjson parses turn_started, tool_started/completed, agent_completed, and turn_completed", () => {
    const dir = mkTemp("abg-tcoder-out-");
    const f = join(dir, "thr-1.ndjson");
    writeFileSync(
      f,
      [
        JSON.stringify({ type: "turn_started", prompt: "修复金额精度", ts: 1798000001000 }),
        JSON.stringify({ type: "tool_started", tool: "edit_file", summary: "src/settlement.mjs", ts: 1798000002000 }),
        JSON.stringify({ type: "tool_completed", tool: "edit_file", ok: true, durationMs: 420, summary: "已更新", ts: 1798000003000 }),
        JSON.stringify({ type: "agent_completed", text: "精度校验与单测已全部完成", ts: 1798000004000 }),
        JSON.stringify({ type: "turn_completed", durationMs: 3100, ts: 1798000005000 }),
      ].join("\n") + "\n",
    );

    const res = readSessionOutputChunk({ filePath: f, source: "tcoder" });
    expect(res.ok).toBe(true);
    expect(res.events.map((e) => e.kind)).toEqual(["user", "tool_call", "tool_result", "text", "turn_end"]);
    expect(res.events[3]?.text).toBe("精度校验与单测已全部完成");
  });
});
