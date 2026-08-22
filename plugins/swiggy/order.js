import { ArgumentError, AuthRequiredError, CommandExecutionError } from '@agentrhq/webcmd/errors';
import { cli, Strategy } from '@agentrhq/webcmd/registry';
import { BASE, DOMAIN } from './auth.js';

export const COUPON_EXCLUSION = /\b(?:bank|upi|credit\s*card|debit\s*card|credit|debit)\b/i;

export function couponIsEligible(text) {
  return Boolean(String(text || '').trim()) && !COUPON_EXCLUSION.test(text);
}

async function waitFor(page, text, timeout = 8) {
  const escaped = String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (let attempt = 0; attempt < timeout; attempt += 1) {
    const present = await page.evaluate(`(() => new RegExp(${JSON.stringify(escaped)}, 'i').test(document.body?.innerText || ''))()`).catch(() => false);
    if (present) return true;
    await page.wait(1);
  }
  return false;
}

async function clickText(page, pattern) {
  const source = pattern instanceof RegExp ? pattern.source : String(pattern);
  return await page.evaluate(`
    (() => {
      const re = new RegExp(${JSON.stringify(source)}, 'i');
      const nodes = [...document.querySelectorAll('button, [role="button"], a, div')];
      const target = nodes.filter((node) => re.test((node.innerText || node.textContent || '').trim()))
        .filter((node) => !node.disabled)
        .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length)[0];
      if (!target) return false;
      target.click();
      return true;
    })()
  `).catch(() => false);
}

async function extractSearchResults(page, dish, limit) {
  return await page.evaluate(`
    (() => {
      const dish = ${JSON.stringify(dish)};
      const limit = ${limit};
      const seen = new Set();
      return [...document.querySelectorAll('a[href]')].map((link) => {
        const href = link.href || '';
        const text = (link.innerText || link.textContent || '').replace(/\\s+/g, ' ').trim();
        const price = text.match(/(?:₹|Rs\\.?\\s*)[ ]*([0-9]+(?:\\.[0-9]+)?)/i);
        return { href, restaurant: text.split(/\\n|\\r/).map((part) => part.trim()).filter(Boolean)[0] || text, item: dish, price: price ? Number(price[1]) : null, text };
      }).filter((row) => /restaurant|\\/restaurants\\//i.test(row.href) && row.text.length > 8 && !seen.has(row.href) && seen.add(row.href)).slice(0, limit);
    })()
  `).catch(() => []);
}

async function addDish(page, dish) {
  const escaped = dish.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const clicked = await page.evaluate(`
    (() => {
      const re = new RegExp(${JSON.stringify(escaped)}, 'i');
      const cards = [...document.querySelectorAll('div, li, article')].filter((node) => re.test(node.innerText || '') && /add/i.test(node.innerText || ''));
      const card = cards.sort((a, b) => a.innerText.length - b.innerText.length)[0];
      const button = card && [...card.querySelectorAll('button, [role="button"]')].find((node) => /add/i.test(node.innerText || ''));
      if (!button) return false;
      button.click();
      return true;
    })()
  `).catch(() => false);
  if (!clicked) await clickText(page, /^add$/i);
  await page.wait(2);
}

async function requireAuthenticatedProfile(page) {
  const state = await page.evaluate(`
    (() => {
      const text = document.body?.innerText || '';
      const loginControl = [...document.querySelectorAll('button, a, [role="button"]')]
        .some((node) => /^(login|sign in|log in)$/i.test((node.innerText || '').trim()));
      return { loginControl, blocked: /log in or sign up|sign in to continue/i.test(text) };
    })()
  `).catch(() => ({ loginControl: true, blocked: true }));
  if (state.loginControl || state.blocked) {
    throw new AuthRequiredError(DOMAIN, 'Swiggy login and a saved delivery location are required. Run `webcmd swiggy login` in the connected browser profile first.');
  }
}

async function applyOwnCoupon(page) {
  await clickText(page, /coupon|apply coupon|view all coupons/i);
  await page.wait(1);
  const applied = await page.evaluate(`
    (() => {
      const re = /\\b(?:bank|upi|credit\\s*card|debit\\s*card|credit|debit)\\b/i;
      const cards = [...document.querySelectorAll('button, [role="button"], li, article, div')]
        .filter((node) => /apply/i.test(node.innerText || '') && !re.test(node.innerText || ''))
        .sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
      if (!cards[0]) return { applied: false, coupon: null };
      const coupon = (cards[0].innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 160);
      cards[0].click();
      return { applied: true, coupon };
    })()
  `).catch(() => ({ applied: false, coupon: null }));
  if (applied.applied) await page.wait(2);
  return applied;
}

async function readPrice(page) {
  return await page.evaluate(`
    (() => {
      const text = document.body?.innerText || '';
      for (const pattern of [/to pay[^₹0-9]{0,30}₹\\s*([0-9,]+(?:\\.[0-9]+)?)/i, /grand total[^₹0-9]{0,30}₹\\s*([0-9,]+(?:\\.[0-9]+)?)/i, /total[^₹0-9]{0,30}₹\\s*([0-9,]+(?:\\.[0-9]+)?)/i]) {
        const match = text.match(pattern);
        if (match) return Number(match[1].replace(/,/g, ''));
      }
      return null;
    })()
  `).catch(() => null);
}

async function processRestaurant(page, result, dish) {
  await page.goto(result.href);
  await page.wait(3);
  await clickText(page, /start afresh|clear cart/i);
  await addDish(page, dish);
  await clickText(page, /view cart|go to cart|cart/i);
  await page.wait(2);
  await clickText(page, /saved address|use this location|deliver here/i);
  const beforeDiscount = await readPrice(page);
  const coupon = await applyOwnCoupon(page);
  const finalPrice = await readPrice(page);
  return { status: finalPrice == null ? 'price_unavailable' : 'ok', restaurant: result.restaurant, item: dish, listedPrice: result.price, beforeDiscount, couponApplied: coupon.applied, coupon: coupon.coupon, finalPrice: finalPrice ?? beforeDiscount, url: result.href };
}

cli({
  site: 'swiggy',
  name: 'order',
  tags: ['search', 'cart', 'coupon'],
  access: 'write',
  description: 'Search a dish and review final cart prices across Swiggy restaurants',
  domain: 'swiggy.in',
  strategy: Strategy.COOKIE,
  browser: true,
  navigateBefore: false,
  args: [
    { name: 'dish', required: true, positional: true, help: 'Dish name to search for' },
    { name: 'limit', type: 'int', default: 3, help: 'Restaurants to process (1-10)' },
  ],
  columns: ['status', 'restaurant', 'item', 'listedPrice', 'beforeDiscount', 'couponApplied', 'coupon', 'finalPrice', 'url'],
  func: async (page, kwargs) => {
    const dish = String(kwargs.dish ?? '').trim();
    const limit = Number(kwargs.limit ?? 3);
    if (!dish) throw new ArgumentError('dish cannot be empty');
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new ArgumentError('--limit must be an integer between 1 and 10');
    await page.goto(`${BASE}/search?query=${encodeURIComponent(dish)}`).catch((error) => { throw new CommandExecutionError(`swiggy search navigation failed: ${error?.message || error}`); });
    await waitFor(page, dish, 10);
    const results = await extractSearchResults(page, dish, limit);
    if (!results.length) throw new CommandExecutionError(`No Swiggy restaurants found for "${dish}"`);
    await requireAuthenticatedProfile(page);
    const rows = [];
    for (const result of results) {
      try { rows.push(await processRestaurant(page, result, dish)); }
      catch (error) { rows.push({ status: 'error', restaurant: result.restaurant, item: dish, listedPrice: result.price, finalPrice: null, error: error?.message || String(error), url: result.href }); }
    }
    return rows;
  },
});