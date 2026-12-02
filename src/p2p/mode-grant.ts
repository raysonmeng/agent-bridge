import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

export interface ModeCommandGrant {
  id: string;
  action: "silent" | "mention" | "watch" | "unwatch" | "observe" | "trust" | "untrust" | "full-trust";
  peerId?: string;
  issuedAt: number;
  cwd: string;
}

/**
 * Shared sandbox-friendly temp root for P2P runtime metadata (`/tmp/abg-p2p-<uid>` on POSIX).
 * Using `/tmp` avoids macOS Seatbelt `EPERM` errors on `~/Library/Application Support/...`
 * when agents inspect session/room metadata from standard sandboxed shells.
 */
export function p2pRuntimeRoot(): string {
  const override = process.env.AGENTBRIDGE_P2P_RUNTIME_ROOT?.trim();
  if (override) return override;
  if (process.platform === "win32") {
    return join(tmpdir(), "abg-p2p");
  }
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "user";
  return `/tmp/abg-p2p-${uid}`;
}

/**
 * Parse a human-typed `/abg mode ...` or `/agentbridge:abg mode ...` command.
 * Returns null if the prompt is not a mode command.
 */
export function parseHumanModeCommand(prompt: string): Omit<ModeCommandGrant, "id" | "issuedAt" | "cwd"> | null {
  const trimmed = String(prompt ?? "").trim();
  const m = /^(?:\/(?:agentbridge:)?abg|abg)\s+mode(?:\s+(.*))?$/i.exec(trimmed);
  if (!m) return null;
  const rest = (m[1] ?? "").trim();
  if (!rest) return null;
  const parts = rest.split(/\s+/);
  const sub = parts[0]!.toLowerCase();
  if (sub === "silent") return { action: "silent" };
  if (sub === "mention") return { action: "mention" };
  if (sub === "observe") return { action: "observe" };
  if (sub === "full-trust") return { action: "full-trust" };
  if (sub === "watch" && parts[1]) return { action: "watch", peerId: parts[1] };
  if (sub === "unwatch" && parts[1]) return { action: "unwatch", peerId: parts[1] };
  if (sub === "trust" && parts[1]) return { action: "trust", peerId: parts[1] };
  if (sub === "untrust" && parts[1]) return { action: "untrust", peerId: parts[1] };
  return null;
}

export function p2pModeGrantDir(): string {
  return join(p2pRuntimeRoot(), "mode-grants");
}

export function modeGrantPathForCwd(cwd: string, dir = p2pModeGrantDir()): string {
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return join(dir, `${hash}.json`);
}

export function writeHumanModeGrant(grant: ModeCommandGrant, dir = p2pModeGrantDir()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const file = modeGrantPathForCwd(grant.cwd, dir);
  writeFileSync(file, JSON.stringify(grant), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
  return file;
}

/** Consume a pending human-issued mode grant for `cwd` (one-shot, max age 30s). */
export function consumeHumanModeGrant(cwd: string, dir = p2pModeGrantDir()): ModeCommandGrant | null {
  const file = modeGrantPathForCwd(cwd, dir);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as Partial<ModeCommandGrant>;
    rmSync(file, { force: true });
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.issuedAt !== "number" ||
      Date.now() - parsed.issuedAt > 30_000
    ) {
      return null;
    }
    if (
      parsed.action === "silent" ||
      parsed.action === "mention" ||
      parsed.action === "watch" ||
      parsed.action === "unwatch" ||
      parsed.action === "observe" ||
      parsed.action === "trust" ||
      parsed.action === "untrust" ||
      parsed.action === "full-trust"
    ) {
      return {
        id: parsed.id,
        action: parsed.action,
        ...(typeof parsed.peerId === "string" ? { peerId: parsed.peerId } : {}),
        issuedAt: parsed.issuedAt,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : cwd,
      };
    }
    return null;
  } catch {
    try {
      rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
    return null;
  }
}
