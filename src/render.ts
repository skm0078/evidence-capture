import Convert from 'ansi-to-html';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';
import { UserError, describeThrown } from './errors';
import type { Manifest } from './types';

const esc = (v: unknown): string =>
  String(v).replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

/**
 * Two DOM nodes, and that separation is the point. `.term` carries converted
 * stdout with escapeXML on, so captured output renders as text and never as
 * markup. `.foot` carries only values this tool computed. There is no path for
 * authored content into either, which is why no image compositing is needed to
 * keep the footer honest.
 */
export function buildHtml(ansi: string, meta: Manifest): string {
  const convert = new Convert({ fg: '#d4d4d4', bg: '#1e1e1e', newline: true, escapeXML: true });
  const body = convert.toHtml(ansi);
  const seconds = (meta.durationMs / 1000).toFixed(1);
  const badge = meta.verifiedInCI ? 'verified-in-ci' : 'captured-locally';

  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box}
body{margin:0;background:#1e1e1e;font-family:Consolas,'DejaVu Sans Mono',monospace}
.term{padding:20px;color:#d4d4d4;font-size:14px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.foot{border-top:1px solid #3a3a3a;padding:10px 20px;color:#7d7d7d;font-size:11px;display:flex;justify-content:space-between;gap:24px}
.foot.sub{border-top:none;padding-top:0}
</style></head><body>
<div class="term">${body}</div>
<div class="foot"><span>$ ${esc(meta.command)}</span><span>exit ${esc(meta.exitCode)} &middot; ${esc(seconds)}s</span></div>
<div class="foot sub"><span>${esc(meta.capturedAt)} &middot; ${esc(meta.gitSha)} &middot; ${esc(meta.platform)}</span><span>${esc(badge)}</span></div>
</body></html>`;
}

export async function renderPng(ansi: string, meta: Manifest, outPath: string): Promise<void> {
  let browser: Browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    // The first-run failure for anyone who installed the package but not the
    // browser it renders with. Playwright's own text is kept because a launch
    // can also fail for reasons no install would fix.
    throw new UserError(`Cannot start the browser that renders evidence images.
Run: npx playwright install chromium

${describeThrown(e)}`);
  }

  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 400 } });
    await page.setContent(buildHtml(ansi, meta));
    await page.screenshot({ path: outPath, fullPage: true });
  } finally {
    await browser.close();
  }
}
