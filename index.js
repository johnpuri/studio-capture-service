import { chromium } from 'playwright';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';

const CAPTURES_DIR = process.env.CAPTURES_DIR || '/captures';
const COMPARISONS_DIR = process.env.COMPARISONS_DIR || '/comparisons';

if (!fs.existsSync(CAPTURES_DIR)) fs.mkdirSync(CAPTURES_DIR, { recursive: true });
if (!fs.existsSync(COMPARISONS_DIR)) fs.mkdirSync(COMPARISONS_DIR, { recursive: true });

/**
 * Mobile Audit Worker: Simulates iPhone 14 (390 x 844)
 */
export async function auditAndCaptureMobile(url, vertical = 'general') {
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
  let flawDetected = 'Generic Mobile Unoptimized';
  const slug = new URL(url).hostname.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const rawCapturePath = path.join(CAPTURES_DIR, `${slug}_mobile_raw.jpg`);

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForTimeout(2000); // Wait for fonts and hero

    // Vertical Flaw Heuristics
    if (vertical === 'restaurant' || vertical === 'cafe') {
      const pdfMenu = await page.$('a[href$=".pdf"], a[href*="menu.pdf"], a[href*="Menu.pdf"]');
      if (pdfMenu) {
        flawDetected = 'Unreadable PDF Menu on Mobile (Requires Pinch & Zoom)';
      }
    } else if (vertical === 'salon' || vertical === 'barber' || vertical === 'spa') {
      const bookButton = await page.$('a[href*="book"], a[href*="schedul"], button:has-text("Book")');
      if (!bookButton) {
        flawDetected = 'No Direct Appointment Booking Above Fold';
      }
    } else if (vertical === 'dentist' || vertical === 'contractor' || vertical === 'plumber') {
      const telLink = await page.$('a[href^="tel:"]');
      if (!telLink) {
        flawDetected = 'Emergency Phone Number Not Clickable on Mobile';
      }
    }

    // Capture mobile viewport (first 750px)
    await page.screenshot({
      path: rawCapturePath,
      clip: { x: 0, y: 0, width: 390, height: 750 },
      type: 'jpeg',
      quality: 85
    });

    console.log(`[Capture Service] Flaw detected: ${flawDetected}. Screenshot saved to ${rawCapturePath}`);
  } catch (err) {
    console.error(`[Capture Service] Failed to capture ${url}:`, err.message);
  } finally {
    await context.close();
    await browser.close();
  }

  return { flawDetected, rawCapturePath, slug };
}

/**
 * Stitch Before vs. After Comparison Image
 */
export async function stitchComparison(beforePath, afterPath, outputPath, businessName, flawText) {
  if (!fs.existsSync(beforePath) || !fs.existsSync(afterPath)) {
    throw new Error('Before or After screenshot missing');
  }

  const beforeImg = await sharp(beforePath).resize(390, 750).toBuffer();
  const afterImg = await sharp(afterPath).resize(390, 750).toBuffer();

  const headerSvg = Buffer.from(`
    <svg width="840" height="900" xmlns="http://www.w3.org/2000/svg">
      <rect width="840" height="900" fill="#0f172a"/>
      <text x="30" y="45" font-family="Arial, sans-serif" font-size="20" font-weight="bold" fill="#ffffff">${businessName} Mobile Experience Review</text>
      <text x="30" y="75" font-family="Arial, sans-serif" font-size="14" fill="#94a3b8">Current: ${flawText} vs. Modern Instant-Load Concept</text>
      <rect x="20" y="95" width="390" height="30" rx="4" fill="#ef4444"/>
      <text x="215" y="115" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">CURRENT WEBSITE (SLOW / BROKEN UX)</text>
      <rect x="430" y="95" width="390" height="30" rx="4" fill="#10b981"/>
      <text x="625" y="115" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">REDESIGNED CONCEPT (INSTANT LOAD)</text>
    </svg>
  `);

  await sharp(headerSvg)
    .composite([
      { input: beforeImg, top: 135, left: 20 },
      { input: afterImg, top: 135, left: 430 }
    ])
    .jpeg({ quality: 85 })
    .toFile(outputPath);

  console.log(`[Capture Service] Comparison image saved to ${outputPath}`);
  return outputPath;
}

if (process.env.TEST_RUN === 'true') {
  auditAndCaptureMobile('https://example.com', 'restaurant');
}
