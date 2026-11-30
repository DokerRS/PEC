import crypto from "node:crypto";
import { readJsonStore, writeJsonAtomic, restrictSecretFilePermissions } from "./jsonStore.js";
import { getXrayRuntimeSettingsPath } from "./storage.js";
import { logger } from "./logger.js";
import type { RemnawaveSubscription } from "./remnawave.js";

/**
 * REMNA-PERUSER-XRAY-1: server-side control plane for the per-user local
 * Xray runtime. The PEC server never runs Xray and never stores subscription
 * pools: it pins the core version the fleet must run, holds the HMAC master
 * secret that derives deterministic per-user localhost proxy credentials, and
 * renders the per-user Xray JSON config (one shared HTTP inbound with one
 * account per user + user->outbound routing rules) that the PEC-App service
 * writes and hot-reloads on the client machine.
 */

export interface XrayRuntimeSettings {
  /** Master switch: when false no xray block is delivered to clients. */
  enabled: boolean;
  /** Xray-core version the fleet must run, e.g. "24.11.11". Empty = client default. */
  version: string;
  /** Shared localhost listener port (HTTP proxy). SOCKS5 uses port + 1. */
  listenPort: number;
  /**
   * XRAY-TESTMODE-1: test switch. When true the Xray delivery gate and the
   * AD kill-switch on the sync endpoints are skipped, so any (even unknown or
   * AD-forbidden) client can pull its per-user Xray runtime for validation.
   * Intended for pilots only; the audit log marks every bypassed request.
   */
  bypassAd: boolean;
}

export const DEFAULT_XRAY_RUNTIME_SETTINGS: XrayRuntimeSettings = {
  enabled: false,
  version: "",
  listenPort: 12080,
  bypassAd: false,
};

function sanitizeSettings(raw: unknown): XrayRuntimeSettings {
  const obj = (raw && typeof raw === "object" && !Array.isArray(raw)) ? (raw as Record<string, unknown>) : {};
  const port = Number(obj.listenPort);
  return {
    enabled: obj.enabled === true,
    version: typeof obj.version === "string" ? obj.version.trim().replace(/^v+/, "") : "",
    listenPort: Number.isInteger(port) && port >= 1 && port <= 65534 ? port : DEFAULT_XRAY_RUNTIME_SETTINGS.listenPort,
    bypassAd: obj.bypassAd === true,
  };
}

/** Returns the persisted settings, or the defaults when the store is absent. */
export function loadXrayRuntimeSettings(): XrayRuntimeSettings {
  const stored = readJsonStore<unknown>(getXrayRuntimeSettingsPath());
  if (!stored) return { ...DEFAULT_XRAY_RUNTIME_SETTINGS };
  return sanitizeSettings(stored);
}

export function saveXrayRuntimeSettings(updates: Partial<XrayRuntimeSettings>): XrayRuntimeSettings {
  const current = loadXrayRuntimeSettings();
  const merged = sanitizeSettings({
    enabled: updates.enabled === undefined ? current.enabled : updates.enabled === true,
    version: updates.version === undefined ? current.version : String(updates.version),
    listenPort: updates.listenPort === undefined ? current.listenPort : updates.listenPort,
    bypassAd: updates.bypassAd === undefined ? current.bypassAd : updates.bypassAd === true,
  });
  const path = getXrayRuntimeSettingsPath();
  // Preserve the HMAC master secret across settings updates (rewriting the
  // file without it would silently invalidate every delivered client credential).
  const existing = readJsonStore<{ masterSecret?: unknown }>(path);
  const payload: Record<string, unknown> = { ...merged };
  if (existing && typeof existing.masterSecret === "string" && existing.masterSecret.length >= 32) {
    payload.masterSecret = existing.masterSecret;
  }
  writeJsonAtomic(path, payload);
  restrictSecretFilePermissions(path);
  logger.info(`[xrayRuntime] Runtime settings updated: enabled=${merged.enabled}, version=${merged.version || "(client default)"}, port=${merged.listenPort}, bypassAd=${merged.bypassAd}`);
  return merged;
}

/**
 * HMAC master secret for per-user proxy credentials. Generated once and kept
 * in the same restricted store file; rotation of this secret invalidates all
 * delivered client credentials (they are re-fetched on the next sync).
 */
function getOrCreateMasterSecret(): string {
  const path = getXrayRuntimeSettingsPath();
  const stored = readJsonStore<{ masterSecret?: unknown }>(path);
  if (stored && typeof stored.masterSecret === "string" && stored.masterSecret.length >= 32) {
    return stored.masterSecret;
  }
  const masterSecret = crypto.randomBytes(32).toString("base64url");
  const settings = loadXrayRuntimeSettings();
  writeJsonAtomic(path, { ...settings, masterSecret });
  restrictSecretFilePermissions(path);
  logger.info("[xrayRuntime] Generated per-user proxy credential master secret");
  return masterSecret;
}

/**
 * Deterministic per-user localhost proxy password: the same AD user always
 * maps to the same credential on every machine, and nothing user-specific is
 * ever persisted server-side.
 */
export function deriveProxySecret(username: string): string {
  const clean = normalizeRemnawaveUsername(username);
  if (!clean) throw new Error("Username is required to derive the proxy secret");
  return crypto
    .createHmac("sha256", getOrCreateMasterSecret())
    .update(`pec-xray-v1:${clean.toLowerCase()}`)
    .digest("base64url")
    .slice(0, 22);
}

/**
 * Deterministic per-user localhost listener port. On terminal servers many
 * users are logged in simultaneously and each runs their own xray process,
 * so a single fixed port would let only the first session bind. The server
 * derives base + (HMAC(user) mod 4096) and ships the exact port in the sync
 * block; clients/extensions never have to recompute it.
 */
export function deriveLocalPort(username: string, basePort: number): number {
  const clean = normalizeRemnawaveUsername(username);
  if (!clean) throw new Error("Username is required to derive the local port");
  const base = Number(basePort);
  if (!Number.isInteger(base) || base < 1 || base > 61438) {
    throw new Error("listenPort must be between 1 and 61438 for per-user port derivation");
  }
  const digest = crypto
    .createHmac("sha256", getOrCreateMasterSecret())
    .update(`pec-xray-port-v1:${clean.toLowerCase()}`)
    .digest();
  return base + (digest.readUInt16BE(0) % 4096);
}

/**
 * AD identity ("DOMAIN\\user", "user@corp.local", "user") -> Remnawave
 * username / proxy account name. Agreed mapping: bare sAMAccountName.
 */
export function normalizeRemnawaveUsername(raw: string): string {
  const value = String(raw || "").trim();
  if (!value) return "";
  const withoutDomain = value.includes("\\") ? value.slice(value.lastIndexOf("\\") + 1) : value;
  const withoutUpn = withoutDomain.includes("@") ? withoutDomain.slice(0, withoutDomain.indexOf("@")) : withoutDomain;
  return withoutUpn;
}

// ----------------- Xray config rendering -----------------

export interface ParsedVlessServer {
  uuid: string;
  host: string;
  port: number;
  name: string;
  flow: string;
  security: string;
  sni: string;
  publicKey: string;
  shortId: string;
  spiderX: string;
  fingerprint: string;
  network: string;
}

/** Parse one vless:// subscription link. Returns null for anything unparseable. */
export function parseVlessLink(link: string): ParsedVlessServer | null {
  let url: URL;
  try {
    url = new URL(String(link || "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "vless:") return null;
  const uuid = decodeURIComponent(url.username || "");
  const host = decodeURIComponent(url.hostname || "");
  const port = Number(url.port);
  if (!uuid || !host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const q = url.searchParams;
  return {
    uuid,
    host,
    port,
    name: decodeURIComponent(url.hash || "").replace(/^#/, "") || `${host}:${port}`,
    flow: q.get("flow") || "",
    security: q.get("security") || "none",
    sni: q.get("sni") || q.get("peer") || "",
    publicKey: q.get("pbk") || "",
    shortId: q.get("sid") || "",
    spiderX: q.get("spx") || "",
    fingerprint: q.get("fp") || "",
    network: q.get("type") || "tcp",
  };
}

function buildVlessOutbound(tag: string, server: ParsedVlessServer): Record<string, unknown> {
  const streamSettings: Record<string, unknown> = { network: server.network, security: server.security };
  if (server.security === "reality") {
    streamSettings.realitySettings = {
      serverName: server.sni || undefined,
      publicKey: server.publicKey || undefined,
      fingerprint: server.fingerprint || "chrome",
      shortId: server.shortId || undefined,
      spiderX: server.spiderX || undefined,
    };
  } else if (server.security === "tls" || server.security === "xtls") {
    streamSettings.tlsSettings = { serverName: server.sni || undefined, insecure: false };
  }
  return {
    tag,
    protocol: "vless",
    settings: {
      vnext: [
        {
          address: server.host,
          port: server.port,
          users: [
            {
              id: server.uuid,
              encryption: "none",
              ...(server.flow ? { flow: server.flow } : {}),
            },
          ],
        },
      ],
    },
    streamSettings,
  };
}

/**
 * XRAY-CFGFIX-1: explicit RFC-reserved ranges replacing the "private" geodata
 * keyword, which Xray 26.x refuses to parse without geoip.dat on disk.
 */
const PRIVATE_IP_CIDRS: string[] = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "255.255.255.255/32",
  "::1/128",
  "fc00::/7",
  "fe80::/10",
  "ff00::/8",
];

export interface XrayUserConfigResult {
  /** Full xray JSON config for this user's local runtime. */
  config: Record<string, unknown>;
  /** Parsed servers the config routes to (names only reach logs/UI, links never persist). */
  servers: Array<{ name: string; host: string; port: number }>;
}

/**
 * Render the per-user Xray config: one shared HTTP inbound on 127.0.0.1 with
 * a single account (the user's derived secret) plus a SOCKS5 companion on
 * port+1, one VLESS outbound per subscription link, and routing rules that
 * pin this user's traffic to their own outbounds (first server by default,
 * remaining servers as same-user failover targets via a tag balancer).
 */
export function buildXrayUserConfig(params: {
  username: string;
  secret: string;
  listenPort: number;
  subscription: Pick<RemnawaveSubscription, "links">;
}): XrayUserConfigResult {
  const user = normalizeRemnawaveUsername(params.username);
  if (!user) throw new Error("Username is required to build the Xray config");
  if (!params.secret) throw new Error("Proxy secret is required to build the Xray config");
  const port = Number(params.listenPort);
  if (!Number.isInteger(port) || port < 1 || port > 65534) {
    throw new Error("listenPort must be between 1 and 65534");
  }

  const servers: ParsedVlessServer[] = [];
  for (const link of params.subscription.links || []) {
    const parsed = parseVlessLink(link);
    if (parsed) servers.push(parsed);
  }
  if (servers.length === 0) {
    throw new Error("Subscription contains no usable VLESS servers");
  }

  const outbounds: Array<Record<string, unknown>> = [];
  const rules: Array<Record<string, unknown>> = [];
  const tags: string[] = [];
  servers.forEach((server, i) => {
    const tag = `remna_${i + 1}`;
    tags.push(tag);
    outbounds.push(buildVlessOutbound(tag, server));
  });

  // All of this user's traffic goes through their own subscription servers.
  // With several servers a tag balancer fails over across the same-user tags;
  // with a single server we pin the outbound directly (XRAY-CFGFIX-1: a
  // one-member balancer is a needless moving part and older cores reject
  // balancer configs outright).
  if (tags.length > 1) {
    rules.push({ type: "field", user: [user], balancerTag: "remna_pool" });
  } else {
    rules.push({ type: "field", user: [user], outboundTag: tags[0] });
  }

  const config: Record<string, unknown> = {
    log: { loglevel: "warning" },
    inbounds: [
      {
        port,
        listen: "127.0.0.1",
        protocol: "http",
        settings: {
          // Account user/pass match the proxyUser/proxyPass delivered in the
          // sync block, so the extension can answer the 407 challenge with
          // exactly the credentials the server published.
          servers: [{ level: 0, user, pass: params.secret, email: user }],
        },
        sniffing: { enabled: true, destOverride: ["http", "tls"] },
      },
      {
        port: port + 1,
        listen: "127.0.0.1",
        protocol: "socks",
        settings: {
          auth: "password",
          accounts: [{ user, pass: params.secret }],
        },
      },
    ],
    outbounds: [
      ...outbounds,
      // Direct fallback keeps LAN/corporate hosts reachable even when the
      // panel subscription is temporarily unreachable.
      { tag: "direct", protocol: "freedom", settings: {} },
      { tag: "block", protocol: "blackhole", settings: {} },
    ],
    routing: {
      domainStrategy: "AsIs",
      rules: [
        // Private networks bypass the tunnel (terminal servers, printers, AD).
        // XRAY-CFGFIX-1: Xray 26.x rejects the "private" keyword in ip rules
        // ("illegal ip rule: private"), so enumerate the RFC-reserved ranges
        // as explicit CIDRs instead.
        { type: "field", network: "tcp,udp", ip: PRIVATE_IP_CIDRS, outboundTag: "direct" },
        ...rules,
      ],
      // XRAY-CFGFIX-1: the key is "balancers" (an array of {tag, selector}).
      // "balancerInfo" is silently ignored and "fallbackTag" breaks core
      // 26.11.9 startup ("not all dependencies are resolved"), so it is
      // omitted — the balancer still fails over across selector members.
      ...(tags.length > 1 ? { balancers: [{ tag: "remna_pool", selector: tags }] } : {}),
    },
  };

  return {
    config,
    // MOCKUP-UI-1: per-server protocol meta ("VLESS / TCP / REALITY") for the
    // client's server list. Purely cosmetic, derived from the parsed link.
    servers: servers.map((s) => ({
      name: s.name,
      host: s.host,
      port: s.port,
      meta: buildServerMeta(s),
    })),
  };
}

/** Human-readable protocol summary for one parsed server (MOCKUP-UI-1). */
function buildServerMeta(s: ParsedVlessServer): string {
  const parts = ["VLESS", (s.network || "tcp").toUpperCase()];
  const sec = (s.security || "none").toLowerCase();
  if (sec === "reality") parts.push("REALITY");
  else if (sec === "tls" || sec === "xtls") parts.push("TLS");
  return parts.join(" / ");
}

/* ------------------------------------------------------------------ */
/* Per-user sync block (shared by /api/app/sync and /api/sync)         */
/* ------------------------------------------------------------------ */

export interface XraySyncBlock {
  enabled: boolean;
  version?: string;
  listenPort?: number;
  socksPort?: number;
  proxyUser?: string;
  proxyPass?: string;
  config?: Record<string, unknown>;
  servers?: Array<{ name: string; host: string; port: number; meta?: string }>;
  /** MOCKUP-UI-1: panel usage/expiry info for the client home page. */
  subscription?: {
    expiresAt?: string;
    trafficUsedBytes?: number;
    trafficLimitBytes?: number;
  };
  reason?: string;
  /** XRAY-TESTMODE-1: true when the block was delivered bypassing AD checks. */
  testMode?: boolean;
}

const XRAY_BLOCK_DISABLED: XraySyncBlock = { enabled: false };

/**
 * MOCKUP-UI-1: extract usage/expiry counters from the panel subscription DTO
 * for the client home page. Byte counters arrive as decimal strings; convert
 * defensively and omit anything non-finite (fail-open — cosmetic data).
 */
export function buildXraySubscriptionInfo(
  user: RemnawaveSubscription["user"] | undefined,
): XraySyncBlock["subscription"] | undefined {
  if (!user) return undefined;
  const info: NonNullable<XraySyncBlock["subscription"]> = {};
  const expiresAt = typeof user.expiresAt === "string" && user.expiresAt.trim() ? user.expiresAt.trim() : "";
  if (expiresAt) info.expiresAt = expiresAt;
  const toNum = (v: string | number | null | undefined): number | undefined => {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  };
  const used = toNum(user.trafficUsedBytes);
  if (used !== undefined) info.trafficUsedBytes = used;
  const limit = toNum(user.trafficLimitBytes);
  if (limit !== undefined) info.trafficLimitBytes = limit;
  return Object.keys(info).length ? info : undefined;
}

/**
 * Build the `xrayRuntime` block delivered to clients/extensions for one AD
 * user. Fail-closed by design: any problem (runtime off, user unknown, panel
 * unreachable, subscription without usable servers) yields
 * `{ enabled: false, reason }` and never throws, so the legacy PAC path keeps
 * working. The subscription link itself is never included — only the rendered
 * config and server names.
 */
export async function buildXraySyncBlock(params: {
  username: string | null | undefined;
  includeConfig?: boolean;
}): Promise<XraySyncBlock> {
  const settings = loadXrayRuntimeSettings();
  if (!settings.enabled) return XRAY_BLOCK_DISABLED;
  const user = normalizeRemnawaveUsername(params.username || "");
  if (!user) return XRAY_BLOCK_DISABLED;

  let subscription;
  try {
    const { fetchRemnawaveSubscription } = await import("./rotate.js");
    subscription = await fetchRemnawaveSubscription(user);
  } catch (err: any) {
    return { enabled: false, reason: "panel_error", version: settings.version, listenPort: settings.listenPort };
  }
  if (!subscription) {
    return { enabled: false, reason: "user_not_found", version: settings.version, listenPort: settings.listenPort };
  }
  if (subscription.user?.isActive === false || !(subscription.links || []).length) {
    return { enabled: false, reason: "no_active_subscription", version: settings.version, listenPort: settings.listenPort };
  }

  try {
    const secret = deriveProxySecret(user);
    // Per-user deterministic localhost port: on terminal servers several
    // users run their own core simultaneously, so a single fixed port would
    // only bind for the first session. Clients/extensions use the port from
    // this block verbatim and never recompute it.
    const basePort = settings.listenPort;
    const listenPort = basePort <= 61438 ? deriveLocalPort(user, basePort) : basePort;
    const rendered = buildXrayUserConfig({
      username: user,
      secret,
      listenPort,
      subscription,
    });
    const block: XraySyncBlock = {
      enabled: true,
      version: settings.version,
      listenPort,
      socksPort: listenPort + 1,
      proxyUser: user,
      proxyPass: secret,
      servers: rendered.servers,
      subscription: buildXraySubscriptionInfo(subscription.user),
    };
    // The extension only needs the local listener coordinates + credentials
    // (PEC-App owns the config file); the native client receives the full
    // rendered config to (re)write xray's config.json.
    if (params.includeConfig) block.config = rendered.config;
    return block;
  } catch {
    return { enabled: false, reason: "no_active_subscription", version: settings.version, listenPort: settings.listenPort };
  }
}
