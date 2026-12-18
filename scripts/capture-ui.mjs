import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const defaultCache = path.join(os.homedir(), '.cache', 'ms-playwright');
const currentPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
const hasChromiumInCurrent =
  currentPath &&
  fs.existsSync(currentPath) &&
  fs.readdirSync(currentPath).some((entry) => entry.startsWith('chromium'));

if (!hasChromiumInCurrent && fs.existsSync(defaultCache)) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = defaultCache;
}

const { chromium } = await import('playwright');

function resolveExecutablePath() {
  const defaultExec = chromium.executablePath();
  if (fs.existsSync(defaultExec)) return undefined;

  for (const baseDir of [defaultCache, '/ms-playwright']) {
    if (!fs.existsSync(baseDir)) continue;
    for (const dir of fs.readdirSync(baseDir)) {
      if (dir.startsWith('chromium_headless_shell')) {
        const candidate = path.join(
          baseDir,
          dir,
          'chrome-headless-shell-linux64',
          'chrome-headless-shell',
        );
        if (fs.existsSync(candidate)) return candidate;
      }
      if (dir.startsWith('chromium-')) {
        const candidate = path.join(baseDir, dir, 'chrome-linux64', 'chrome');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

const BASE_URL = process.env.CAPTURE_URL || 'http://127.0.0.1:3000';
const OUT_DIR = path.resolve(process.cwd(), 'ui-captures');

fs.mkdirSync(OUT_DIR, { recursive: true });

async function settle(page, ms = 250) {
  await page.evaluate(() => document.fonts?.ready?.catch(() => {}));
  await page.waitForTimeout(ms);
}

/**
 * Captures the full scrollable page without sticky sidebars, sticky headers,
 * or fixed bottom mobile nav bars clipping or floating mid-screenshot.
 */
async function captureFullPage(page, filename) {
  await settle(page, 250);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.addStyleTag({
    content: `
      #pw-capture-tmp-style { display: none; }
      aside.sticky { position: static !important; height: auto !important; }
      header.sticky { position: static !important; }
      nav[aria-label="Mobile navigation"] { position: static !important; width: 100% !important; }
      [data-sonner-toaster] { display: none !important; }
    `,
  });
  await page.waitForTimeout(100);
  await page.screenshot({
    path: path.join(OUT_DIR, filename),
    fullPage: true,
  });
  await page.evaluate(() => {
    const styles = Array.from(document.querySelectorAll('style'));
    const last = styles[styles.length - 1];
    if (last && last.textContent?.includes('pw-capture-tmp-style')) {
      last.remove();
    }
  });
}

/**
 * Expands inner overflow-y-auto containers inside a drawer or modal and resizes
 * the viewport height temporarily so the backdrop + full unclipped content fit cleanly.
 */
async function captureOverlay(page, filename, targetViewport = { width: 1440, height: 900 }) {
  await settle(page, 250);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.addStyleTag({
    content: `
      #pw-overlay-tmp-style { display: none; }
      [data-sonner-toaster] { display: none !important; }
      aside[aria-label="Holding evidence and FIFO lots"],
      aside[aria-label="Holding evidence and FIFO lots"] > div,
      div.fixed.inset-0.z-50 > aside,
      div.fixed.inset-0.z-50 > aside > div,
      [role="dialog"],
      [role="dialog"] > div,
      [role="dialog"] > div > div {
        max-height: none !important;
        height: auto !important;
        overflow: visible !important;
      }
      div.fixed.inset-0.z-50 {
        position: absolute !important;
        min-height: 100% !important;
        align-items: flex-start !important;
        padding-top: 24px !important;
        padding-bottom: 24px !important;
      }
    `,
  });
  await page.waitForTimeout(120);

  const neededHeight = await page.evaluate((minH) => {
    const overlay = document.querySelector(
      'aside[aria-label="Holding evidence and FIFO lots"], div.fixed.inset-0.z-50 > aside, [role="dialog"] > div',
    );
    const rect = overlay ? overlay.getBoundingClientRect() : null;
    return Math.ceil(Math.max(minH, (rect?.height ?? 750) + 96));
  }, targetViewport.height);

  await page.setViewportSize({ width: targetViewport.width, height: neededHeight });
  await page.waitForTimeout(120);
  await page.screenshot({
    path: path.join(OUT_DIR, filename),
    fullPage: false,
  });

  await page.evaluate(() => {
    const styles = Array.from(document.querySelectorAll('style'));
    const last = styles[styles.length - 1];
    if (last && last.textContent?.includes('pw-overlay-tmp-style')) {
      last.remove();
    }
  });
  await page.setViewportSize(targetViewport);
}

async function clickNav(page, label) {
  await page
    .locator('aside nav[aria-label="Primary navigation"] button', { hasText: label })
    .first()
    .click();
  await settle(page, 250);
}

async function main() {
  const executablePath = resolveExecutablePath();
  const browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

  // Clear localStorage so every capture starts from deterministic clean Public Demo baseline
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('fp_theme', 'dark');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await settle(page, 400);

  // 01: Desktop Overview (Dark)
  await captureFullPage(page, '01-desktop-overview-dark.png');

  // 02: Desktop Portfolio Table + Saved Views (Dark)
  await clickNav(page, 'Portfolio');
  await captureFullPage(page, '02-desktop-portfolio-dark.png');

  // 03: Desktop Portfolio Grouped-by-Sector + Sector Cross-Filter
  await page.selectOption('select[aria-label="Group holdings by dimension"]', 'sector');
  await page.getByRole('button', { name: /Information Technology/i }).first().click();
  await captureFullPage(page, '03-desktop-portfolio-grouped-dark.png');

  // Reset grouping & filter cleanly before opening representative TCS holding drawer
  await page.getByRole('button', { name: /Clear \(Information Technology\)/i }).click();
  await page.selectOption('select[aria-label="Group holdings by dimension"]', 'none');
  await settle(page, 200);

  // 04: Representative Single-Holding Traceability Drawer (TCS)
  await page.locator('table tbody tr', { hasText: 'TCS' }).first().click();
  await page.waitForSelector('aside[aria-label="Holding evidence and FIFO lots"]');
  await captureOverlay(page, '04-desktop-holding-drawer-tcs-dark.png');
  await page.getByRole('button', { name: 'Close holding detail' }).click();
  await settle(page, 150);

  // 05: Desktop Activity Transaction Ledger (Dark)
  await clickNav(page, 'Activity');
  await captureFullPage(page, '05-desktop-activity-ledger-dark.png');

  // 06: Desktop Record Transaction Modal (Dark)
  await page.getByRole('button', { name: /Record Transaction/i }).click();
  await page.waitForSelector('[role="dialog"]');
  await captureOverlay(page, '06-desktop-activity-modal-dark.png');
  await page.getByRole('button', { name: 'Close modal' }).click();
  await settle(page, 150);

  // 07: Desktop Intelligence + Value Bridge + Member x Sector Matrix (Dark)
  await clickNav(page, 'Intelligence');
  await captureFullPage(page, '07-desktop-intelligence-dark.png');

  // 08: Desktop Tax Intelligence (PAN-segregated + 112A Bar) (Dark)
  await clickNav(page, 'Tax');
  await captureFullPage(page, '08-desktop-tax-dark.png');

  // 09: Desktop Attention & Reconciliation Queue (Dark)
  await clickNav(page, 'Attention');
  await captureFullPage(page, '09-desktop-attention-dark.png');

  // 10: Desktop Exception Resolution Modal (WIPRO missing cost basis)
  await page.getByRole('button', { name: /Resolve Exception/i }).first().click();
  await page.waitForSelector('[role="dialog"]');
  await captureOverlay(page, '10-desktop-attention-resolve-dark.png');
  await page.getByRole('button', { name: 'Close modal' }).click();
  await settle(page, 150);

  // 11: Desktop Documents Workspace + Gmail Scan Discovery
  await clickNav(page, 'Documents');
  await page.getByRole('button', { name: /Scan Financial Inbox/i }).click();
  await settle(page, 300);
  await captureFullPage(page, '11-desktop-documents-dark.png');

  // 12: Desktop Document Evidence Preview Modal (Extracted Rows + SHA-256)
  await page.getByRole('button', { name: /Inspect/i }).first().click();
  await page.waitForSelector('[role="dialog"]');
  await captureOverlay(page, '12-desktop-document-preview-dark.png');
  await page.getByRole('button', { name: 'Close modal' }).click();
  await settle(page, 150);

  // 13: Desktop Family, Accounts (PANs + Demats + Bank Accounts + Onboarding + Audit)
  await clickNav(page, 'Family & Accounts');
  await captureFullPage(page, '13-desktop-family-accounts-dark.png');

  // 14: Desktop Global Command Palette (Cmd/Ctrl+K)
  await page.locator('header button', { hasText: /Jump to stock/i }).click();
  await page.waitForSelector('[role="dialog"]');
  await page.locator('[role="dialog"] input[type="text"]').fill('TCS');
  await captureOverlay(page, '14-desktop-command-palette-dark.png');
  await page.getByRole('button', { name: 'Close modal' }).click();
  await settle(page, 150);

  // 15: Desktop Overview in Light Theme (Theme Contrast Verification)
  await clickNav(page, 'Overview');
  await page.locator('header button[aria-label="Toggle color theme"]').click();
  await settle(page, 250);
  await captureFullPage(page, '15-desktop-overview-light.png');

  // Switch back to Dark Mode for clean Mobile captures
  await page.locator('header button[aria-label="Toggle color theme"]').click();
  await settle(page, 200);

  // 16: Mobile Overview (390x844 Dark)
  const mobileViewport = { width: 390, height: 844 };
  const mobileCtx = await browser.newContext({
    viewport: mobileViewport,
    isMobile: true,
    hasTouch: true,
  });
  const mPage = await mobileCtx.newPage();
  mPage.on('pageerror', (err) => consoleErrors.push(`mobile pageerror: ${err.message}`));

  await mPage.goto(BASE_URL, { waitUntil: 'networkidle' });
  await mPage.evaluate(() => localStorage.setItem('fp_theme', 'dark'));
  await mPage.reload({ waitUntil: 'networkidle' });
  await settle(mPage, 350);
  await captureFullPage(mPage, '16-mobile-overview-dark.png');

  // 17: Mobile Portfolio Touch List (390x844 Dark)
  await mPage
    .locator('nav[aria-label="Mobile navigation"] button', { hasText: 'Portfolio' })
    .click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '17-mobile-portfolio-dark.png');

  // 19: Mobile Holding Evidence Drawer (TCS)
  await mPage.locator('div.lg\\:hidden button', { hasText: 'TCS' }).first().click();
  await mPage.waitForSelector('aside[aria-label="Holding evidence and FIFO lots"]');
  await captureOverlay(mPage, '19-mobile-holding-drawer-tcs-dark.png', mobileViewport);
  await mPage.getByRole('button', { name: 'Close holding detail' }).click();
  await settle(mPage, 150);

  // 20: Mobile Activity Ledger (390x844 Dark)
  await mPage
    .locator('nav[aria-label="Mobile navigation"] button', { hasText: 'Activity' })
    .click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '20-mobile-activity-dark.png');

  // 23: Mobile Attention & Reconciliation Queue (390x844 Dark)
  await mPage
    .locator('nav[aria-label="Mobile navigation"] button', { hasText: 'Attention' })
    .click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '23-mobile-attention-dark.png');

  // 18: Mobile More Bottom Sheet (390x844 Dark)
  await mPage
    .locator('nav[aria-label="Mobile navigation"] button', { hasText: 'More' })
    .click();
  await mPage.waitForSelector('[role="dialog"]');
  await settle(mPage, 200);
  await mPage.screenshot({
    path: path.join(OUT_DIR, '18-mobile-more-sheet-dark.png'),
    fullPage: false,
  });

  // 21: Mobile Intelligence (via More Sheet)
  await mPage.locator('[role="dialog"] button', { hasText: 'Intelligence' }).click();
  await settle(mPage, 300);
  await captureFullPage(mPage, '21-mobile-intelligence-dark.png');

  // 22: Mobile Tax Intelligence (via More Sheet)
  await mPage.locator('nav[aria-label="Mobile navigation"] button', { hasText: 'More' }).click();
  await mPage.waitForSelector('[role="dialog"]');
  await mPage.locator('[role="dialog"] button', { hasText: 'Tax' }).click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '22-mobile-tax-dark.png');

  // 24: Mobile Documents & Gmail Scan (via More Sheet)
  await mPage.locator('nav[aria-label="Mobile navigation"] button', { hasText: 'More' }).click();
  await mPage.waitForSelector('[role="dialog"]');
  await mPage.locator('[role="dialog"] button', { hasText: 'Documents' }).click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '24-mobile-documents-dark.png');

  // 25: Mobile Family & Accounts (via More Sheet)
  await mPage.locator('nav[aria-label="Mobile navigation"] button', { hasText: 'More' }).click();
  await mPage.waitForSelector('[role="dialog"]');
  await mPage.locator('[role="dialog"] button', { hasText: 'Family & Accounts' }).click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '25-mobile-family-accounts-dark.png');

  // 26: Mobile Notifications Drawer (Bell icon in mobile top bar)
  await mPage.locator('header.lg\\:hidden button[aria-label="Notifications"]').click();
  await mPage.waitForSelector('div.fixed.inset-0.z-50 > aside');
  await captureOverlay(mPage, '26-mobile-notifications-drawer-dark.png', mobileViewport);
  await mPage.locator('div.fixed.inset-0.z-50 > aside button').first().click();
  await settle(mPage, 150);

  // 27: Mobile Overview in Light Theme (via More Sheet theme toggle + Home tab)
  await mPage.locator('nav[aria-label="Mobile navigation"] button', { hasText: 'Home' }).click();
  await settle(mPage, 200);
  await mPage.locator('nav[aria-label="Mobile navigation"] button', { hasText: 'More' }).click();
  await mPage.waitForSelector('[role="dialog"]');
  await mPage.locator('[role="dialog"] button', { hasText: 'Theme' }).click();
  await mPage.getByRole('button', { name: 'Close modal' }).click();
  await settle(mPage, 250);
  await captureFullPage(mPage, '27-mobile-overview-light.png');

  await browser.close();

  const files = fs.readdirSync(OUT_DIR).sort();
  console.log(`Captured ${files.length} UI screenshots to ${OUT_DIR}:`);
  for (const f of files) {
    console.log(`  - ${f}`);
  }
  if (consoleErrors.length > 0) {
    console.error('Runtime console errors detected:', consoleErrors);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
