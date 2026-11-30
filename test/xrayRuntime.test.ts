import "./helpers/setup.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import {
  loadXrayRuntimeSettings,
  saveXrayRuntimeSettings,
  deriveProxySecret,
  deriveLocalPort,
  normalizeRemnawaveUsername,
  parseVlessLink,
  buildXrayUserConfig,
  buildXraySyncBlock,
  buildXraySubscriptionInfo,
  DEFAULT_XRAY_RUNTIME_SETTINGS,
} from "../src/xrayRuntime.js";
import { createXrayRuntimeRouter } from "../src/routes/xrayRuntimeRoutes.js";
import { createTokenAuthMiddleware, isPublicApiPath } from "../src/middleware/security.js";
import { getXrayRuntimeSettingsPath } from "../src/storage.js";
import { getBinaryCacheDir, isValidXrayVersion, getCachedXrayBinary, deleteCachedXrayBinary, type XrayBinaryMeta } from "../src/xrayBinaries.js";
import { TEST_TOKEN, TEST_ADMIN_TOKEN } from "./helpers/setup.js";

/**
 * REMNA-PERUSER-XRAY-1: control-plane store, per-user credential derivation,
 * subscription link parsing, and per-user Xray config rendering.
 */

function resetStore() {
  fs.rmSync(getXrayRuntimeSettingsPath(), { force: true });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  // Mirrors server.ts: the server-wide admin gate runs BEFORE the routers and
  // must let the fleet-only download route through (isPublicApiPath). Without
  // this layer the production 401 ("X-ADMIN-TOKEN required") is invisible to
  // the router-level tests.
  const adminAuth = createTokenAuthMiddleware(() => TEST_ADMIN_TOKEN, "x-admin-token");
  app.use("/api", (req: any, res: any, next: any) => {
    if (isPublicApiPath(req.path)) return next();
    return adminAuth(req, res, next);
  });
  app.use("/api/xray-runtime", createXrayRuntimeRouter((req: any, res: any, next: any) => {
    const token = req.headers["x-admin-token"];
    if (token && token === TEST_ADMIN_TOKEN) return next();
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }, () => TEST_TOKEN));
  return app;
}

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const server = buildApp().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await fn(base);
  } finally {
    if (typeof (server as any).closeAllConnections === "function") (server as any).closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("XR-1: settings default when store absent; save/load round-trip with sanitization", () => {
  resetStore();
  assert.deepEqual(loadXrayRuntimeSettings(), DEFAULT_XRAY_RUNTIME_SETTINGS);

  const saved = saveXrayRuntimeSettings({ enabled: true, version: "v24.11.11", listenPort: 12700 });
  assert.equal(saved.enabled, true);
  assert.equal(saved.version, "24.11.11", "leading v is stripped");
  assert.equal(saved.listenPort, 12700);
  assert.equal(saved.bypassAd, false, "AD bypass defaults to off");
  assert.deepEqual(loadXrayRuntimeSettings(), { enabled: true, version: "24.11.11", listenPort: 12700, bypassAd: false });

  // XRAY-TESTMODE-1: bypassAd round-trips and is a real boolean gate.
  const testMode = saveXrayRuntimeSettings({ bypassAd: true });
  assert.equal(testMode.bypassAd, true);
  assert.equal(loadXrayRuntimeSettings().bypassAd, true, "flag persists across loads");
  const testOff = saveXrayRuntimeSettings({ bypassAd: "yes" as unknown as boolean });
  assert.equal(testOff.bypassAd, false, "non-boolean bypassAd stays false");

  // Garbage port falls back to default; non-boolean enabled stays false.
  const bad = saveXrayRuntimeSettings({ enabled: "yes" as unknown as boolean, listenPort: 99999 });
  assert.equal(bad.enabled, false);
  assert.equal(bad.listenPort, DEFAULT_XRAY_RUNTIME_SETTINGS.listenPort);
  resetStore();
});

test("XR-1: deriveProxySecret is deterministic per user and unique across users", () => {
  resetStore();
  const a1 = deriveProxySecret("ivanov");
  const a2 = deriveProxySecret("DOMAIN\\ivanov");
  const a3 = deriveProxySecret("ivanov@corp.local");
  assert.equal(a1, a2, "DOMAIN\\user maps to same secret");
  assert.equal(a1, a3, "UPN maps to same secret");
  assert.equal(a1.length, 22);
  assert.notEqual(a1, deriveProxySecret("petrov"));
  assert.throws(() => deriveProxySecret("  "));

  // Master secret persists in the store file and is stable across calls.
  const onDisk = JSON.parse(fs.readFileSync(getXrayRuntimeSettingsPath(), "utf-8"));
  assert.ok(typeof onDisk.masterSecret === "string" && onDisk.masterSecret.length >= 32);
  assert.equal(deriveProxySecret("ivanov"), a1);
  resetStore();
});

test("XR-1: deriveLocalPort is deterministic, user-unique, and inside the range", () => {
  resetStore();
  const p1 = deriveLocalPort("CORP\\ivanov", 12080);
  assert.equal(deriveLocalPort("ivanov@corp.local", 12080), p1, "same identity -> same port");
  assert.ok(p1 >= 12080 && p1 < 12080 + 4096, "port within derived range");
  assert.notEqual(deriveLocalPort("petrov", 12080), p1);
  assert.throws(() => deriveLocalPort("  ", 12080));
  assert.throws(() => deriveLocalPort("ivanov", 70000));
  resetStore();
});

test("XR-1: normalizeRemnawaveUsername strips domain and UPN suffixes", () => {
  assert.equal(normalizeRemnawaveUsername("CORP\\ivanov"), "ivanov");
  assert.equal(normalizeRemnawaveUsername("ivanov@corp.local"), "ivanov");
  assert.equal(normalizeRemnawaveUsername("  ivanov  "), "ivanov");
  assert.equal(normalizeRemnawaveUsername("ivanov"), "ivanov");
  assert.equal(normalizeRemnawaveUsername(""), "");
});

test("XR-1: parseVlessLink accepts vless links and rejects everything else", () => {
  const link = "vless://11111111-2222-3333-4444-555555555555@edge1.corp:443?security=reality&pbk=PUBKEY&sid=ab&spx=%2F&fp=chrome&flow=xtls-rprx-vision&sni=site.example&type=tcp#Edge%201";
  const parsed = parseVlessLink(link);
  assert.ok(parsed);
  assert.equal(parsed!.uuid, "11111111-2222-3333-4444-555555555555");
  assert.equal(parsed!.host, "edge1.corp");
  assert.equal(parsed!.port, 443);
  assert.equal(parsed!.security, "reality");
  assert.equal(parsed!.publicKey, "PUBKEY");
  assert.equal(parsed!.flow, "xtls-rprx-vision");
  assert.equal(parsed!.name, "Edge 1");

  assert.equal(parseVlessLink("vmess://abc@host:443"), null);
  assert.equal(parseVlessLink("not a url"), null);
  assert.equal(parseVlessLink("vless://@host:443"), null);
  assert.equal(parseVlessLink(""), null);
});

test("XR-1: buildXrayUserConfig renders shared inbound, per-user account, and own outbounds", () => {
  const links = [
    "vless://aaaaaaaa-0000-0000-0000-000000000001@edge1.corp:443?security=reality&pbk=K1&fp=chrome&flow=xtls-rprx-vision#Edge%201",
    "vless://aaaaaaaa-0000-0000-0000-000000000002@edge2.corp:8443?security=tls&sni=edge2.corp#Edge%202",
    "ss://not-vless@edge3:8388",
  ];
  const { config, servers } = buildXrayUserConfig({
    username: "CORP\\ivanov",
    secret: "derived-secret",
    listenPort: 12080,
    subscription: { links },
  });

  assert.equal(servers.length, 2, "only vless links are usable");
  const inbounds = config.inbounds as any[];
  assert.equal(inbounds.length, 2);
  assert.equal(inbounds[0].protocol, "http");
  assert.equal(inbounds[0].listen, "127.0.0.1");
  assert.equal(inbounds[0].port, 12080);
  assert.equal(inbounds[0].settings.servers[0].user, "ivanov");
  assert.equal(inbounds[0].settings.servers[0].pass, "derived-secret");
  assert.equal(inbounds[0].settings.servers[0].email, "ivanov");
  assert.equal(inbounds[1].protocol, "socks");
  assert.equal(inbounds[1].port, 12081);

  const outbounds = config.outbounds as any[];
  assert.equal(outbounds.length, 4, "2 vless + direct + block");
  assert.equal(outbounds[0].tag, "remna_1");
  assert.equal(outbounds[0].settings.vnext[0].address, "edge1.corp");
  assert.equal(outbounds[0].streamSettings.security, "reality");
  assert.equal(outbounds[1].streamSettings.security, "tls");
  assert.equal(outbounds[1].settings.vnext[0].users[0].encryption, "none");

  const routing = config.routing as any;
  assert.deepEqual(routing.balancers[0].selector, ["remna_1", "remna_2"]);
  assert.equal(routing.balancers[0].tag, "remna_pool");
  assert.equal(routing.balancerInfo, undefined, "XRAY-CFGFIX-1: balancerInfo key is ignored by xray, must not be emitted");
  assert.equal(routing.balancers[0].fallbackTag, undefined, "XRAY-CFGFIX-1: fallbackTag breaks xray 26.x startup");
  const userRule = routing.rules.find((r: any) => r.user);
  assert.deepEqual(userRule.user, ["ivanov"]);
  assert.equal(userRule.balancerTag, "remna_pool");
  const ipRule = routing.rules.find((r: any) => r.ip);
  assert.ok(ipRule, "private IP bypass rule present");
  assert.ok(!ipRule.ip.includes("private"), "XRAY-CFGFIX-1: 'private' keyword rejected by xray 26.x, must be CIDRs");

  // MOCKUP-UI-1: per-server protocol meta for the client home page.
  assert.equal(servers[0].meta, "VLESS / TCP / REALITY");
  assert.equal(servers[1].meta, "VLESS / TCP / TLS");
});

test("MOCKUP-UI-1: buildXraySubscriptionInfo converts panel counters defensively", () => {
  const info = buildXraySubscriptionInfo({
    expiresAt: "2027-01-31T00:00:00.000Z",
    trafficUsedBytes: "1073741824",
    trafficLimitBytes: 5368709120,
  } as any);
  assert.deepEqual(info, {
    expiresAt: "2027-01-31T00:00:00.000Z",
    trafficUsedBytes: 1073741824,
    trafficLimitBytes: 5368709120,
  });

  assert.equal(buildXraySubscriptionInfo(undefined), undefined);
  assert.equal(buildXraySubscriptionInfo({} as any), undefined);
  // garbage / negative counters are omitted, valid ones kept (fail-open cosmetic data)
  assert.deepEqual(
    buildXraySubscriptionInfo({ expiresAt: "  ", trafficUsedBytes: "abc", trafficLimitBytes: "-5" } as any),
    undefined
  );
  assert.deepEqual(
    buildXraySubscriptionInfo({ expiresAt: "2027-05-04", trafficUsedBytes: "-5", trafficLimitBytes: "900" } as any),
    { expiresAt: "2027-05-04", trafficLimitBytes: 900 }
  );
});

test("XR-1: buildXrayUserConfig fails closed on empty subscription and bad port", () => {
  assert.throws(
    () => buildXrayUserConfig({ username: "ivanov", secret: "s", listenPort: 12080, subscription: { links: [] } }),
    /no usable VLESS/i
  );
  assert.throws(
    () =>
      buildXrayUserConfig({
        username: "ivanov",
        secret: "s",
        listenPort: 70000,
        subscription: { links: ["vless://u@h:443"] },
      }),
    /listenPort/i
  );
});

test("XR-1: /api/xray-runtime is admin-only and round-trips settings", async () => {
  resetStore();
  await withServer(async (base) => {
    const anon = await fetch(`${base}/api/xray-runtime`);
    assert.strictEqual(anon.status, 401, "anonymous read must be rejected");

    const fleet = await fetch(`${base}/api/xray-runtime`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-fleet-token": TEST_TOKEN },
      body: JSON.stringify({ enabled: true }),
    });
    assert.strictEqual(fleet.status, 401, "fleet token must NOT have write access");

    const post = await fetch(`${base}/api/xray-runtime`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-token": TEST_ADMIN_TOKEN },
      body: JSON.stringify({ enabled: true, version: "24.11.11", listenPort: 12500, bypassAd: true }),
    });
    assert.strictEqual(post.status, 200);
    const body = await post.json();
    assert.equal(body.ok, true);
    assert.equal(body.enabled, true);
    assert.equal(body.version, "24.11.11");
    assert.equal(body.listenPort, 12500);
    assert.equal(body.bypassAd, true, "XRAY-TESTMODE-1: admin can toggle AD bypass");

    const get = await fetch(`${base}/api/xray-runtime`, { headers: { "x-admin-token": TEST_ADMIN_TOKEN } });
    assert.strictEqual(get.status, 200);
    const getBody = await get.json();
    assert.equal(getBody.enabled, true);
    assert.equal(getBody.listenPort, 12500);
    assert.equal(getBody.bypassAd, true, "XRAY-TESTMODE-1: AD bypass readable via GET");
    // The master secret must never leak through the admin API.
    assert.ok(!JSON.stringify(getBody).includes("masterSecret"));
  });
  resetStore();
});

test("XR-1: /api/xray-runtime/versions is admin-only and tolerates GitHub outages", async () => {
  resetStore();
  await withServer(async (base) => {
    const anon = await fetch(`${base}/api/xray-runtime/versions`);
    assert.strictEqual(anon.status, 401, "anonymous versions lookup must be rejected");

    // The sandboxed test environment may not reach api.github.com (TLS
    // interception): a healthy answer is 200 with a versions array, an
    // upstream failure must surface as a clean 502, never a crash.
    const admin = await fetch(`${base}/api/xray-runtime/versions`, { headers: { "x-admin-token": TEST_ADMIN_TOKEN } });
    assert.ok(admin.status === 200 || admin.status === 502, `unexpected status ${admin.status}`);
    const body = await admin.json();
    if (admin.status === 200) {
      assert.equal(body.ok, true);
      assert.ok(Array.isArray(body.versions));
      for (const v of body.versions) {
        assert.equal(isValidXrayVersion(v.version), true, `bad version entry: ${JSON.stringify(v)}`);
      }
    } else {
      assert.equal(body.ok, false);
    }
  });
  resetStore();
});

test("XR-1: buildXraySyncBlock fails closed when runtime disabled or panel unreachable", async () => {
  resetStore();
  // Runtime off -> plain disabled block, no reason.
  const off = await buildXraySyncBlock({ username: "ivanov" });
  assert.deepEqual(off, { enabled: false });

  saveXrayRuntimeSettings({ enabled: true, version: "24.11.11", listenPort: 12080 });
  // No username -> still disabled without a reason (legacy flow, no noise).
  const noUser = await buildXraySyncBlock({ username: "  " });
  assert.deepEqual(noUser, { enabled: false });

  // Enabled + user, but no Remnawave panel configured in the test env:
  // fetchRemnawaveSubscription throws -> panel_error, never a crash.
  const err = await buildXraySyncBlock({ username: "CORP\\ivanov" });
  assert.equal(err.enabled, false);
  assert.equal(err.reason, "panel_error");
  resetStore();
});

test("XR-1: pinned core binary download is fleet-authenticated and cache-backed", async () => {
  resetStore();
  const version = "99.99.99";
  deleteCachedXrayBinary(version);
  await withServer(async (base) => {
    // Unknown/garbage versions are rejected before any file access.
    const anon = await fetch(`${base}/api/xray-runtime/binaries/${version}/download`);
    assert.strictEqual(anon.status, 403, "anonymous download must be rejected");

    const badTok = await fetch(`${base}/api/xray-runtime/binaries/${version}/download`, {
      headers: { "x-fleet-token": "wrong-token" },
    });
    assert.strictEqual(badTok.status, 403);

    const badVer = await fetch(`${base}/api/xray-runtime/binaries/..%2F..%2Fetc/download`, {
      headers: { "x-fleet-token": TEST_TOKEN },
    });
    assert.ok(badVer.status === 400 || badVer.status === 404, "path traversal must not resolve");

    const missing = await fetch(`${base}/api/xray-runtime/binaries/${version}/download`, {
      headers: { "x-fleet-token": TEST_TOKEN },
    });
    assert.strictEqual(missing.status, 404, "uncached version -> 404");

    // Admin fetch endpoint validates the version without touching GitHub
    // for malformed input.
    const badFetch = await fetch(`${base}/api/xray-runtime/binaries/fetch`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-token": TEST_ADMIN_TOKEN },
      body: JSON.stringify({ version: "not-a-version" }),
    });
    assert.strictEqual(badFetch.status, 400);

    // Simulate a cached binary and stream it back with the sha256 header.
    const dir = getBinaryCacheDir();
    const exePath = `${dir}/xray-${version}.exe`;
    const payload = Buffer.concat([Buffer.alloc(1024 * 1024, 0x4d), Buffer.from("pec-test-payload")]);
    fs.writeFileSync(exePath, payload);
    const meta: XrayBinaryMeta = {
      version,
      asset: "Xray-windows-64.zip",
      sha256: crypto.createHash("sha256").update(payload).digest("hex"),
      sizeBytes: payload.length,
      fetchedAt: new Date().toISOString(),
    };
    fs.writeFileSync(`${dir}/xray-${version}.json`, JSON.stringify(meta));

    const cached = getCachedXrayBinary(version);
    assert.ok(cached && cached.meta.sha256 === meta.sha256);

    const dl = await fetch(`${base}/api/xray-runtime/binaries/${version}/download`, {
      headers: { "x-fleet-token": TEST_TOKEN },
    });
    assert.strictEqual(dl.status, 200);
    assert.equal(dl.headers.get("x-sha256"), meta.sha256);
    const buf = Buffer.from(await dl.arrayBuffer());
    assert.equal(buf.length, payload.length);

    const del = await fetch(`${base}/api/xray-runtime/binaries/${version}`, {
      method: "DELETE",
      headers: { "x-admin-token": TEST_ADMIN_TOKEN },
    });
    assert.strictEqual(del.status, 200);
    assert.equal((await del.json()).removed, true);
    assert.ok(!fs.existsSync(exePath));
  });
  assert.equal(isValidXrayVersion("24.11.11"), true);
  assert.equal(isValidXrayVersion("24.11"), false);
  resetStore();
});
