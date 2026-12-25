// Looks at every view of every project: a screenshot each, and any error the page logs.
//   node tools/look.cjs <out folder> [scale] [project-view …]
const { chromium } = require('playwright'); const fs = require('node:fs');
(async () => {
    const [out, scale = '1', ...only] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
    const b = await chromium.launch(); const jobs = [];
    for (const p of ['rentals', 'thermosphere', 'workbook', 'atlas']) for (const v of ['overview', 'map', 'flow', 'life', 'trace', 'play', 'access', 'changes', 'code']) if (!only.length || only.includes(`${p}-${v}`)) jobs.push([p, v]);
    let bad = 0;
    const work = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) { const [p, v] = j; const page = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: Number(scale), colorScheme: 'light' });
        page.on('pageerror', e => { bad++; console.log(p, v, 'ERROR', e.message.slice(0, 300)); }); page.on('console', m => { if (m.type() === 'error') { bad++; console.log(p, v, 'console', m.text().slice(0, 300)); } });
        const t = Date.now(); await page.goto(`http://localhost:4791/#${p}-${v}`); await page.waitForFunction(() => { const m = document.querySelector('main'); return m && m.children.length && !m.textContent.startsWith('Reading the model'); }, null, { timeout: 8000 }); await page.waitForTimeout(500);
        if (v === 'play') { await page.click('.time li:last-child button'); await page.waitForTimeout(700); }
        await page.screenshot({ path: `${out}/${p}-${v}.png` }); if (Date.now() - t > 4000) console.log(p, v, Date.now() - t, 'ms'); await page.close(); } };
    await Promise.all([1, 2, 3, 4].map(work)); await b.close(); console.log(bad, 'errors');
})();
