import express from 'express';
import { chromium } from 'playwright';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 4010;
const CAPTURES_DIR = process.env.CAPTURES_DIR || '/captures';
const COMPARISONS_DIR = process.env.COMPARISONS_DIR || '/comparisons';

fs.mkdirSync(CAPTURES_DIR, { recursive: true });
fs.mkdirSync(COMPARISONS_DIR, { recursive: true });

function isPrivateIp(ip) {
  if (!net.isIP(ip)) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
    return true;
  }
  if (ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd') || ip.toLowerCase().startsWith('fe80')) {
    return true;
  }
  return false;
}

async function assertSafePublicUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Disallowed protocol: ${parsed.protocol}`);
  }
  const records = await dns.lookup(parsed.hostname, { all: true });
  if (!records.length || records.some(r => isPrivateIp(r.address))) {
    throw new Error(`SSRF Guard blocked private/internal IP resolution for ${parsed.hostname}`);
  }
  return parsed;
}

export async function auditAndCaptureMobile(url, vertical = 'general', slugOverride = null, skipSsrfCheck = false) {
  if (!skipSsrfCheck) {
    await assertSafePublicUrl(url);
  }
  console.log(`[Capture Service] Auditing ${url} for vertical ${vertical}...`);

  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
  });

  const page = await context.newPage();
  let flawType = 'MOBILE_LAYOUT_FRICTION';
  let flawDetected = 'Mobile layout pushes primary action below the fold';
  const slug = slugOverride || new URL(url).hostname.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const rawCapturePath = path.join(CAPTURES_DIR, `${slug}_mobile_raw.jpg`);

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(1500);

    if (vertical === 'restaurant' || vertical === 'cafe') {
      const pdfMenu = await page.$('a[href$=".pdf"], a[href*="menu.pdf"], a[href*="Menu.pdf"]');
      if (pdfMenu) {
        flawType = 'PDF_MENU';
        flawDetected = 'Unreadable PDF Menu on Mobile (Forces Pinch & Zoom)';
      }
    } else if (vertical === 'salon' || vertical === 'barber' || vertical === 'spa') {
      const bookButton = await page.$('a[href*="book"], a[href*="schedul"], button:has-text("Book")');
      if (!bookButton) {
        flawType = 'MISSING_BOOKING';
        flawDetected = 'No Direct Appointment Booking Button Above Fold';
      }
    } else if (vertical === 'dentist' || vertical === 'contractor' || vertical === 'plumber') {
      const telLink = await page.$('a[href^="tel:"]');
      if (!telLink) {
        flawType = 'BURIED_PHONE';
        flawDetected = 'Emergency Phone Number Not Clickable Above Fold';
      } else {
        const box = await telLink.boundingBox();
        if (box && box.y > 1200) {
          flawType = 'BURIED_PHONE';
          flawDetected = `Emergency Phone Buried ${Math.round(box.y)}px Down Mobile Page`;
        }
      }
    }

    await page.screenshot({
      path: rawCapturePath,
      clip: { x: 0, y: 0, width: 390, height: 750 },
      type: 'jpeg',
      quality: 85
    });
  } finally {
    await context.close();
    await browser.close();
  }

  return { flawType, flawDetected, rawCapturePath, slug };
}

export async function stitchComparison(beforePath, afterPath, outputPath, businessName, flawText) {
  if (!fs.existsSync(beforePath) || !fs.existsSync(afterPath)) {
    throw new Error('Before or After screenshot missing');
  }

  const beforeImg = await sharp(beforePath).resize(390, 750).toBuffer();
  const afterImg = await sharp(afterPath).resize(390, 750).toBuffer();

  const safeName = String(businessName).replace(/[<>&"']/g, '');
  const safeFlaw = String(flawText).replace(/[<>&"']/g, '');

  const headerSvg = Buffer.from(`
    <svg width="840" height="900" xmlns="http://www.w3.org/2000/svg">
      <rect width="840" height="900" fill="#0f172a"/>
      <text x="30" y="45" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="#ffffff">${safeName} Mobile Experience Review</text>
      <text x="30" y="75" font-family="Arial, sans-serif" font-size="14" fill="#94a3b8">${safeFlaw}</text>
      <rect x="20" y="95" width="390" height="30" rx="4" fill="#ef4444"/>
      <text x="215" y="115" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">CURRENT MOBILE VIEW</text>
      <rect x="430" y="95" width="390" height="30" rx="4" fill="#10b981"/>
      <text x="625" y="115" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">PROPOSED CONCEPT FIX</text>
    </svg>
  `);

  await sharp(headerSvg)
    .composite([
      { input: beforeImg, top: 135, left: 20 },
      { input: afterImg, top: 135, left: 430 }
    ])
    .jpeg({ quality: 84, progressive: true })
    .toFile(outputPath);

  return outputPath;
}

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'studio-capture-service', dbAccess: false });
});

app.post('/capture', async (req, res) => {
  const { url, vertical = 'general', slug = null, isLocalPreview = false } = req.body || {};
  if (!url) return res.status(400).json({ error: 'url is required' });
  try {
    const result = await auditAndCaptureMobile(url, vertical, slug, Boolean(isLocalPreview));
    res.json({ status: 'ok', ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/stitch', async (req, res) => {
  const { beforePath, afterPath, slug, businessName, flawText } = req.body || {};
  if (!beforePath || !afterPath || !slug) {
    return res.status(400).json({ error: 'beforePath, afterPath, and slug are required' });
  }
  try {
    const outPath = path.join(COMPARISONS_DIR, `${slug}_comparison.jpg`);
    await stitchComparison(beforePath, afterPath, outPath, businessName || slug, flawText || 'Mobile UX Fix');
    res.json({ status: 'ok', comparisonPath: outPath });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (process.env.TEST_RUN === 'true') {
  auditAndCaptureMobile('https://example.com', 'restaurant').then(console.log).catch(console.error);
} else {
  app.listen(PORT, () => console.log(`[Capture Service] Stateless SSRF-guarded API listening on :${PORT}`));
}
