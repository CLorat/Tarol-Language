// Films the lens: frames from the browser with their own times, joined by ffmpeg.  node tools/film.cjs <out folder> <flow|play|review>
const { chromium } = require('playwright'); const fs = require('node:fs'), { execFileSync } = require('node:child_process');
const W = 1440, H = 810;
const films = {
    async flow({ open, say, click, move, hold, lens, page }) {
        await open('rentals-map'); await say('The map: what the model consists of, and what causes what'); await hold(2600);
        await say('ThermoSphere, a real product: six contexts, events that start commands elsewhere'); await open('thermosphere-map'); await hold(2200); await move('.node >> nth=6'); await hold(1800);
        await open('rentals-flow'); await say('A flow: who does what, which rules hold, what is recorded, what follows by itself'); await hold(2600);
        await lens(() => { const l = window.lens.flow, t = [...document.querySelectorAll('.node[data-card]')].find(n => n.querySelector('header b').title === 'MarkRentalOverdue'); l.centre(t.dataset.card, 1.1); }); await say('Every wire is a value, coloured by its type'); await hold(2600);
        await click('.node:has-text("MarkRentalOverdue") header'); await say('Pick a step: the rule in plain words, the model, and the C# it becomes'); await hold(3000);
        await click('.right button:has-text("Generated C#")'); await hold(3000);
        await open('thermosphere-trace'); await say('Follow one value: where it is entered, kept and shown, and who can read it'); await hold(4200);
        await open('rentals-code'); await say('The code itself: read only, every name can be clicked'); await hold(3000);
    },
    async play({ open, say, click, hold, page }) {
        await open('rentals-play'); await say('The model runs: its own tests, step by step, without a backend');
        await page.selectOption('.tests', 'Rentals.OverdueByItselfAfterADay'); await hold(700); await click('.go'); await page.waitForSelector('.pass', { timeout: 30000 }); await hold(1800);
        await say('Your turn: start from nothing as the rider Rita'); await page.selectOption('.tests', { index: 0 }); await hold(900);
        await click('.offers button:has-text("StartRental")'); await hold(700); await click('text=Do it'); await hold(3600);
        await say('Returning in the same minute: the rule says no'); await click('.offers button:enabled:has-text("ReturnBike")'); await hold(500); await click('text=Do it'); await hold(4200);
        await say('Let a day pass: the timer acts by itself'); await click('.wait button:has-text("1 day")'); await hold(6500);
        await say('Now Rita returns the bike: the fee, the invoice and the lists follow'); await click('.offers button:enabled:has-text("ReturnBike")'); await hold(500); await click('text=Do it'); await hold(12500);
    },
    async review({ open, say, click, move, hold, lens, page }) {
        await open('rentals-changes'); await say('A pull request, as a change of the model instead of a text diff'); await hold(2600);
        await click('.revs button:has-text("tasks in parallel")'); await hold(3600);
        await open('rentals-overview'); await say('What the model’s own tests reach, and what stands out'); await hold(3400);
        await open('rentals-life'); await say('The life of a rental'); await hold(1800); await click('.opts input[type=checkbox]'); await say('Which steps does a test take, and how often?'); await hold(3000);
        await open('rentals-access'); await say('Who can do and read what'); await hold(2600);
        await open('rentals-map'); await page.selectOption('.as select', { label: 'Mechanic' }); await say('See as Mechanic: what that role has no part in steps back'); await hold(3200);
    },
};
(async () => {
    const [out, name] = process.argv.slice(2), dir = `${out}/.${name}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const b = await chromium.launch({ args: ['--force-device-scale-factor=2', `--window-size=${W},${H}`] }), page = await (await b.newContext({ viewport: null, colorScheme: 'light' })).newPage();
    let bad = 0; page.on('pageerror', e => { bad++; console.log(name, e.message); });
    const ready = async () => { await page.waitForFunction(() => { const m = document.querySelector('main'); return m && m.children.length && !m.textContent.startsWith('Reading the model'); }); };
    await page.goto(`http://localhost:4791/#${{ flow: 'rentals-map', play: 'rentals-play', review: 'rentals-changes' }[name]}`); await ready();
    await page.evaluate(() => { const c = document.createElement('div'); c.id = 'pointer'; c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11-7 1-4 7z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>'; c.style.cssText = 'position:fixed;left:0;top:0;z-index:99;pointer-events:none;transform:translate(720px,420px);transition:transform .45s ease'; const t = document.createElement('div'); t.id = 'caption'; t.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:98;background:#16171a;color:#fff;font:600 19px var(--sans);padding:11px 22px;border-radius:9px;white-space:nowrap;pointer-events:none;box-shadow:0 6px 28px #0004'; document.body.append(c, t); });
    const cdp = await page.context().newCDPSession(page), frames = [];
    cdp.on('Page.screencastFrame', f => { const n = `${String(frames.length).padStart(5, '0')}.jpg`; frames.push([n, f.metadata.timestamp]); fs.writeFileSync(`${dir}/${n}`, Buffer.from(f.data, 'base64')); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
    const hold = ms => page.waitForTimeout(ms);
    const move = async s => { const l = page.locator(s).first(); await l.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {}); const r = await l.boundingBox({ timeout: 4000 }); const x = r.x + Math.min(r.width / 2, 90), y = r.y + r.height / 2; await page.evaluate(([x, y]) => { document.getElementById('pointer').style.transform = `translate(${x}px,${y}px)`; }, [x, y]); await hold(480); await page.mouse.move(x, y); return [x, y]; };
    const click = async s => { const [x, y] = await move(s); await page.mouse.click(x, y); };
    const open = async h => { await page.evaluate(h => { location.hash = h; }, h); await hold(150); await ready(); };
    const say = t => page.evaluate(t => { document.getElementById('caption').textContent = t; }, t);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90 });
    await films[name]({ open, say, click, move, hold, lens: f => page.evaluate(f), page });
    await cdp.send('Page.stopScreencast'); const end = Date.now() / 1000; await b.close();
    fs.writeFileSync(`${dir}/list.txt`, frames.map(([n, t], i) => `file '${n}'\nduration ${Math.max(0.001, (frames[i + 1]?.[1] ?? Math.max(t + 0.5, end)) - t).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-vf', 'fps=30,scale=1920:-2', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/lens-${name}.mp4`]);
    fs.rmSync(dir, { recursive: true }); console.log(name, frames.length, 'frames', bad, 'errors');
})();
