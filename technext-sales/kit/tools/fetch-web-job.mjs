// What an AI worker runs for a fetch_web job: read the page in a real browser and hand the HTML to the portal.
// The page never passes through the model, so nothing is summarised or mistyped, and the model spends no tokens on it.
//
//   PORTAL_TOKEN=<token with draft.write and jobs> node tools/fetch-web-job.mjs \
//     --portal https://<portal> --slug <lead> --source <src_id> --job <j_id> --url <address>
//   (the last four come from get_job: job.id, job.slug, job.ref.source_id, job.ref.url)
//   --html-file <file>  uses that file instead of a browser (for trying it out)
// Afterwards the worker calls complete_job (or fail_job with a short reason). The token is read from the environment only.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { assertPublicUrl } from "../adapters/web/fetch.mjs";

export const MAX_PAGE_CHARS = 2 * 1024 * 1024;

class FetchWebError extends Error { constructor(code, extra = {}) { super(code); this.code = code; Object.assign(this, extra); } }

/** The same job always posts with the same command id, so a retry is a replay and never a second ingest. */
export const commandIdFor = (jobId) => "fw_" + createHash("sha256").update(String(jobId)).digest("hex").slice(0, 24);

export async function runFetchWebJob({ portal, token, slug, source, job, url }, { render, fetchImpl = fetch, lookup, checkUrl = true } = {}) {
  if (checkUrl) await assertPublicUrl(url, lookup);   // public https only, like the portal (throws invalid_url); skipped only when a file replaces the browser
  let page;
  try { page = await render(url); } catch { throw new FetchWebError("render_failed"); }
  const html = String(page?.html ?? "");
  if (!html.trim()) throw new FetchWebError("empty_page");
  if (html.length > MAX_PAGE_CHARS) throw new FetchWebError("page_too_large");
  const base = String(portal).replace(/\/+$/, "");
  let res;
  try {
    res = await fetchImpl(`${base}/api/v1/leads/${encodeURIComponent(slug)}/sources/${encodeURIComponent(source)}/page`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin: base },
      body: JSON.stringify({ command_id: commandIdFor(job), job_id: job, html, final_url: page.finalUrl || url }),
    });
  } catch { throw new FetchWebError("portal_unreachable"); }
  if (res.status !== 202) {
    let reason = "";
    try { reason = String((await res.json())?.error ?? ""); } catch {}
    throw new FetchWebError("portal_refused", { status: res.status, message: `portal_refused ${res.status}${reason ? " " + reason : ""}` });
  }
  return { ok: true, status: res.status };
}

if (process.argv[1] && process.argv[1].endsWith("fetch-web-job.mjs")) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
  const need = { portal: arg("--portal"), slug: arg("--slug"), source: arg("--source"), job: arg("--job"), url: arg("--url") };
  const token = process.env.PORTAL_TOKEN;
  if (!token || Object.values(need).some((v) => !v)) { console.error("usage: PORTAL_TOKEN=... node tools/fetch-web-job.mjs --portal URL --slug S --source SRC --job J --url ADDRESS [--html-file F]"); process.exit(2); }
  const file = arg("--html-file");
  const render = file ? async (url) => ({ html: readFileSync(file, "utf8"), finalUrl: url })
    : async (url) => { const { renderWithBrowser } = await import("./lib/browser-render.mjs"); return { html: await renderWithBrowser(url), finalUrl: url }; };
  runFetchWebJob({ ...need, token }, { render, checkUrl: !file }).then((r) => console.log(`handed in (${r.status}); now complete_job`), (e) => { console.error(`failed: ${e.code}${e.status ? " " + e.status : ""}`); process.exit(1); });
}
