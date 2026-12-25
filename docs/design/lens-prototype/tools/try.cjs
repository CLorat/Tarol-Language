// Uses the lens as a person would: dark, on a phone, and with steps of one's own.  node tools/try.cjs <out folder>
const { chromium } = require('playwright');
(async () => {
    const out = process.argv[2], b = await chromium.launch(); let bad = 0;
    const page = async (o, hash) => { const p = await b.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...o }); p.on('pageerror', e => { bad++; console.log(hash, e.message); }); await p.goto('http://localhost:4791/#' + hash); await p.waitForFunction(() => { const m = document.querySelector('main'); return m && m.children.length && !m.textContent.startsWith('Reading the model'); }); await p.waitForTimeout(500); return p; };
    const dark = async v => { const p = await page({ colorScheme: 'dark' }, v); await p.screenshot({ path: `${out}/dark-${v}.png` }); };
    const phone = async v => { const p = await page({ viewport: { width: 390, height: 844 } }, v); const wide = await p.evaluate(() => document.documentElement.scrollWidth); if (wide > 390) { bad++; console.log(v, 'scrolls sideways', wide); } await p.screenshot({ path: `${out}/phone-${v}.png` }); };
    const own = async () => { const p = await page({}, 'rentals-play'); const say = async s => console.log(s, '|', (await p.locator('.verdict').last().textContent().catch(() => '')), '|', await p.locator('.happened li').count(), 'events');
        const settle = async () => { await p.selectOption('[aria-label=Speed]', '4'); await p.waitForTimeout(3500); };
        await p.selectOption('.tests', { index: 0 }); await p.waitForTimeout(300);
        await p.locator('.offers button', { hasText: 'StartRental' }).first().click(); await p.screenshot({ path: `${out}/own-form.png` }); await p.getByText('Do it').click(); await settle(); await say('start');
        await p.locator('.offers button:enabled', { hasText: /Return|End|Finish/ }).first().click(); await p.getByText('Do it').click(); await settle(); await say('return');
        await p.getByText('1 week').click(); await settle(); await say('a week'); await p.screenshot({ path: `${out}/own.png` }); };
    await Promise.all([dark('rentals-flow'), dark('rentals-overview'), dark('rentals-play'), phone('rentals-overview'), phone('rentals-flow'), phone('rentals-play'), phone('rentals-changes'), own()]);
    await b.close(); console.log(bad, 'problems'); process.exit(bad ? 1 : 0);
})();
