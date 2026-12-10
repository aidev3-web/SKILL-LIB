import dns from "node:dns";
import { isIP } from "node:net";
import { AppError } from "../../contracts/errors.mjs";

// shortcut: DNS rebinding — we check the lookup result, but fetch re-resolves the host
// when it connects, so a hostile DNS server could answer differently the second time.
// Upgrade: pin the resolved IP with an undici dispatcher (custom connect lookup).

// Parse an IPv4 or IPv6 literal to 16 bytes (IPv4 becomes IPv4-mapped); null if invalid.
function toBytes(ip) {
  if (isIP(ip) === 4) return [...Array(10).fill(0), 255, 255, ...ip.split(".").map(Number)];
  if (isIP(ip) !== 6) return null;
  let s = ip.split("%")[0].toLowerCase();
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4[1].split(".").map(Number);
    s = s.slice(0, -v4[1].length) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  const [head, tail] = s.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return groups.flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]);
}

function isPublic(ip) {
  const b = toBytes(ip);
  if (!b) return false;
  const mapped = b.slice(0, 10).every((x) => x === 0) && b[10] === 255 && b[11] === 255;
  if (mapped) {
    const [a, c] = [b[12], b[13]];
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 || // unspecified, private, loopback, multicast+reserved
      (a === 169 && c === 254) || // link-local + cloud metadata
      (a === 172 && c >= 16 && c <= 31) ||
      (a === 192 && c === 168) ||
      (a === 100 && c >= 64 && c <= 127) || // CGNAT
      (a === 198 && (c === 18 || c === 19)) || // benchmarking 198.18/15
      (a === 192 && c === 0 && b[14] <= 2 && b[14] !== 1) || // 192.0.0/24 and 192.0.2/24
      (a === 198 && c === 51 && b[14] === 100) || // TEST-NET-2
      (a === 203 && c === 0 && b[14] === 113) // TEST-NET-3
    );
  }
  // Only global unicast 2000::/3 is allowed; this drops ::, ::1, ULA, link-local, multicast, IPv4-compatible,
  // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48) and IPv4-translated forms, which can all embed an IPv4 address.
  if ((b[0] & 0xe0) !== 0x20) return false;
  // 6to4, Teredo and documentation also embed or mask IPv4: blocked outright rather than decoded.
  if (b[0] === 0x20 && b[1] === 0x02) return false; // 2002::/16
  if (b[0] === 0x20 && b[1] === 0x01 && (b[2] === 0 && b[3] === 0 || b[2] === 0x0d && b[3] === 0xb8)) return false; // 2001:0::/32, 2001:db8::/32
  return true;
}

export async function assertPublicUrl(raw, lookup = dns.promises.lookup) {
  let u;
  try { u = new URL(raw); } catch { throw new AppError("invalid_url", { reason: "unparseable" }); }
  if (u.protocol !== "https:") throw new AppError("invalid_url", { reason: "not_https" });
  if (u.username || u.password) throw new AppError("invalid_url", { reason: "credentials" });
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let addrs;
  if (isIP(host)) addrs = [host];
  else {
    try { addrs = (await lookup(host, { all: true })).map((a) => a.address); }
    catch { throw new AppError("fetch_failed", { reason: "dns" }); }
  }
  if (!addrs.length || !addrs.every(isPublic)) throw new AppError("invalid_url", { reason: "private_address" });
  return u;
}

async function readCapped(res, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw new AppError("fetch_failed", { reason: "too_large" });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchPage(
  url,
  { lookup = dns.promises.lookup, fetchImpl = fetch, timeoutMs = 10_000, maxBytes = 2 * 1024 * 1024, maxRedirects = 3 } = {},
) {
  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, rej) => {
    timer = setTimeout(() => { ctl.abort(); rej(new AppError("fetch_failed", { reason: "timeout" })); }, timeoutMs);
  });
  const run = async () => {
    let current = url;
    for (let hop = 0; ; hop++) {
      const u = await assertPublicUrl(current, lookup);
      let res;
      try {
        res = await fetchImpl(u.href, { redirect: "manual", signal: ctl.signal, headers: { "user-agent": "TechNextPortal/1.0", accept: "text/html" } });
      } catch (e) {
        if (e instanceof AppError) throw e;
        throw new AppError("fetch_failed", { reason: "network" });
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        if (hop >= maxRedirects) throw new AppError("fetch_failed", { reason: "too_many_redirects" });
        try { current = new URL(res.headers.get("location"), u).href; }
        catch { throw new AppError("fetch_failed", { reason: "bad_redirect" }); }
        await res.body?.cancel().catch(() => {});
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        await res.body?.cancel().catch(() => {});
        throw new AppError("fetch_failed", { reason: "status", status: res.status });
      }
      if (!/^(text\/html|application\/xhtml\+xml)/i.test(res.headers.get("content-type") ?? ""))
      { await res.body?.cancel().catch(() => {}); throw new AppError("fetch_failed", { reason: "not_html" }); }
      try {
        return { html: await readCapped(res, maxBytes), finalUrl: u.href };
      } catch (e) {
        if (e instanceof AppError) throw e;
        throw new AppError("fetch_failed", { reason: "network" });
      }
    }
  };
  try {
    return await Promise.race([run(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
