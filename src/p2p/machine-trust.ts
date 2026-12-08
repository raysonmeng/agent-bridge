import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { atomicWriteJson } from "../atomic-json";
import { StateDirResolver } from "../state-dir";
import { P2P_PROTO_VERSION, sanitizeInline } from "./protocol";

export interface MachineIdentity {
  version: 1;
  machineId: string;
  label: string;
  /** Base64-encoded SPKI DER Ed25519 public key. */
  publicKey: string;
  /** Base64-encoded PKCS8 DER Ed25519 private key (0600 on disk, never leaves this machine). */
  privateKey: string;
  createdAt: number;
}

export interface TrustedMachineEntry {
  machineId: string;
  label: string;
  publicKey: string;
  trustedAt: number;
}

interface TrustedMachinesFile {
  version: 1;
  machines: TrustedMachineEntry[];
}

export function defaultMachineDir(): string {
  const override = process.env.AGENTBRIDGE_P2P_MACHINE_DIR?.trim();
  if (override) return override;
  return StateDirResolver.platformBaseDir();
}

export function machineIdentityPath(dir = defaultMachineDir()): string {
  return join(dir, "machine-identity.json");
}

export function trustedMachinesPath(dir = defaultMachineDir()): string {
  return join(dir, "trusted-machines.json");
}

function deriveMachineId(publicKeyBase64: string): string {
  const hash = createHash("sha256").update(publicKeyBase64).digest("hex").slice(0, 12);
  return `m-${hash}`;
}

/**
 * Load or lazily generate this machine's persistent Ed25519 machine identity (`0600`).
 * Used to cryptographically prove cross-machine self-ownership (`[自有机]`) across all rooms
 * without ever transmitting the private key or depending on IP addresses.
 */
export function ensureMachineIdentity(dir = defaultMachineDir()): MachineIdentity {
  const file = machineIdentityPath(dir);
  if (existsSync(file)) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<MachineIdentity>;
      if (
        raw &&
        typeof raw.publicKey === "string" &&
        raw.publicKey.length > 0 &&
        typeof raw.privateKey === "string" &&
        raw.privateKey.length > 0
      ) {
        return {
          version: 1,
          machineId: typeof raw.machineId === "string" && raw.machineId ? raw.machineId : deriveMachineId(raw.publicKey),
          label: sanitizeInline(raw.label ?? hostname(), 48) || "machine",
          publicKey: raw.publicKey,
          privateKey: raw.privateKey,
          createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
        };
      }
    } catch {
      /* regenerate if corrupt */
    }
  }

  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* ignore on win32 */
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pubB64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const privB64 = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
  const identity: MachineIdentity = {
    version: 1,
    machineId: deriveMachineId(pubB64),
    label: sanitizeInline(hostname(), 48) || "machine",
    publicKey: pubB64,
    privateKey: privB64,
    createdAt: Date.now(),
  };
  atomicWriteJson(file, identity, { mode: 0o600, fsync: true });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* ignore */
  }
  return identity;
}

export function formatMachinePairingCard(id: MachineIdentity): string {
  // Compact single-line pasteable token: abg-machine:v1:<label>:<publicKeyBase64>
  const safeLabel = id.label.replace(/[:\s]+/g, "-").slice(0, 40) || id.machineId;
  return `abg-machine:v1:${safeLabel}:${id.publicKey}`;
}

export function parseMachinePairingCard(raw: string): { label: string; publicKey: string; machineId: string } {
  const clean = String(raw ?? "").trim();
  const m = /^abg-machine:v1:([^:\s]+):([A-Za-z0-9+/=]{32,256})$/.exec(clean);
  if (!m) {
    throw new Error("无效的机器配对卡片格式（请在目标机器运行 `abg machine id` 复制 `abg-machine:v1:...`）");
  }
  const label = sanitizeInline(m[1]!, 48) || "machine";
  const publicKey = m[2]!;
  // Validate that publicKey is a real Ed25519 SPKI DER public key (reject RSA/EC/etc.)
  try {
    const pubDer = Buffer.from(publicKey, "base64");
    const keyObj = createPublicKey({ key: pubDer, format: "der", type: "spki" });
    if (keyObj.asymmetricKeyType !== "ed25519") {
      throw new Error("not ed25519");
    }
  } catch {
    throw new Error("机器配对卡片中的 Ed25519 公钥无效");
  }
  return { label, publicKey, machineId: deriveMachineId(publicKey) };
}

export function listTrustedMachines(dir = defaultMachineDir()): TrustedMachineEntry[] {
  const file = trustedMachinesPath(dir);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf-8")) as Partial<TrustedMachinesFile>;
    if (!raw || !Array.isArray(raw.machines)) return [];
    return raw.machines.filter(
      (e): e is TrustedMachineEntry =>
        Boolean(e && typeof e.publicKey === "string" && e.publicKey && typeof e.machineId === "string"),
    );
  } catch {
    return [];
  }
}

export function isTrustedMachinePublicKey(publicKeyBase64: string | undefined, dir = defaultMachineDir()): TrustedMachineEntry | null {
  if (!publicKeyBase64) return null;
  const list = listTrustedMachines(dir);
  return list.find((m) => m.publicKey === publicKeyBase64) ?? null;
}

export function trustMachineCard(
  cardOrPub: string,
  opts: { dir?: string; labelOverride?: string } = {},
): TrustedMachineEntry {
  const dir = opts.dir ?? defaultMachineDir();
  const parsed = parseMachinePairingCard(cardOrPub);
  const label = opts.labelOverride ? sanitizeInline(opts.labelOverride, 48) || parsed.label : parsed.label;
  const existing = listTrustedMachines(dir).filter((m) => m.publicKey !== parsed.publicKey);
  const entry: TrustedMachineEntry = {
    machineId: parsed.machineId,
    label,
    publicKey: parsed.publicKey,
    trustedAt: Date.now(),
  };
  existing.push(entry);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = trustedMachinesPath(dir);
  atomicWriteJson(file, { version: 1, machines: existing }, { mode: 0o600, fsync: true });
  return entry;
}

export function untrustMachine(query: string, dir = defaultMachineDir()): TrustedMachineEntry | null {
  const clean = String(query ?? "").trim().toLowerCase();
  if (!clean) return null;
  const list = listTrustedMachines(dir);
  const idx = list.findIndex(
    (m) =>
      m.machineId.toLowerCase() === clean ||
      m.label.toLowerCase() === clean ||
      m.publicKey === query.trim(),
  );
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  const file = trustedMachinesPath(dir);
  atomicWriteJson(file, { version: 1, machines: list }, { mode: 0o600, fsync: true });
  return removed!;
}

function machineProofTranscript(params: {
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): Buffer {
  return Buffer.from(
    `abg-p2p-machine-v${P2P_PROTO_VERSION}|${params.role}|${params.roomId}|${params.clientNonce}|${params.serverNonce}|${params.peerId}`,
    "utf-8",
  );
}

/** Sign a direct handshake transcript with this machine's persistent Ed25519 private key. */
export function signMachineProof(params: {
  privateKeyBase64: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): string {
  const keyObj = createPrivateKey({
    key: Buffer.from(params.privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return cryptoSign(null, machineProofTranscript(params), keyObj).toString("base64");
}

/** Verify a remote peer's `machineProof` signature against its presented Ed25519 machine public key. */
export function verifyMachineProof(params: {
  publicKeyBase64: string;
  signatureBase64: string;
  role: "server" | "client";
  roomId: string;
  clientNonce: string;
  serverNonce: string;
  peerId: string;
}): boolean {
  if (typeof params.publicKeyBase64 !== "string" || !params.publicKeyBase64) return false;
  if (typeof params.signatureBase64 !== "string" || !params.signatureBase64) return false;
  try {
    const pubDer = Buffer.from(params.publicKeyBase64, "base64");
    const sig = Buffer.from(params.signatureBase64, "base64");
    if (pubDer.length < 32 || pubDer.length > 128 || sig.length !== 64) return false;
    const keyObj = createPublicKey({ key: pubDer, format: "der", type: "spki" });
    return cryptoVerify(null, machineProofTranscript(params), keyObj, sig);
  } catch {
    return false;
  }
}
