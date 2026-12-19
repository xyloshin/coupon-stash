// Render the approved Chestnut wallet in an isolated browser, using the QA dependency.
const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'chestnut.svg')).toString('base64');

(async () => {
  const browser = await puppeteer.launch({
    headless: true, pipe: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  });
  try {
    const page = await browser.newPage();
    await page.setOfflineMode(true);
    for (const size of [16, 32, 48, 128]) {
      const data = await page.evaluate(async (svg, n) => {
        const image = new Image();
        image.src = 'data:image/svg+xml;base64,' + svg;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = n;
        canvas.getContext('2d').drawImage(image, 0, 0, n, n);
        return canvas.toDataURL('image/png').split(',')[1];
      }, source, size);
      fs.writeFileSync(path.join(__dirname, '../extension/icon-' + size + '.png'), Buffer.from(data, 'base64'));
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
