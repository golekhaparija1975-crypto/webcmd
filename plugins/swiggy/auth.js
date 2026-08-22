import { AuthRequiredError } from '@agentrhq/webcmd/errors';
import { registerSiteAuthCommands } from '@agentrhq/webcmd/plugin-runtime';

export const BASE = 'https://www.swiggy.com';
export const DOMAIN = 'swiggy.in';

function buildIdentityProbe() {
  return `
    (() => {
      const text = document.body?.innerText || '';
      const storage = Object.keys(localStorage).join(' ');
      const hasLoginControl = [...document.querySelectorAll('button, a, [role="button"]')]
        .some((node) => /^(login|sign in|log in)$/i.test((node.innerText || '').trim()));
      const authenticated = !hasLoginControl && !/log in or sign up|sign in to continue/i.test(text) && /token|user|profile|account/i.test(storage + ' ' + text);
      if (!authenticated) throw new Error('Swiggy login is not verified in this browser profile');
      return { logged_in: true, profile: 'connected' };
    })()
  `;
}

function buildOpenLogin() {
  return `
    (() => {
      const login = [...document.querySelectorAll('button, a, [role="button"], div')]
        .find((node) => /^(login|sign in|log in)$/i.test((node.innerText || '').trim()));
      if (!login) return { opened: false, detail: 'login_control_missing' };
      login.click();
      return { opened: true };
    })()
  `;
}

async function verifySwiggy(page) {
  await page.goto(BASE);
  await page.wait(2);
  try {
    return await page.evaluate(buildIdentityProbe());
  } catch (error) {
    throw new AuthRequiredError(DOMAIN, error?.message || 'Swiggy login is not verified');
  }
}

registerSiteAuthCommands({
  site: 'swiggy',
  domain: DOMAIN,
  loginUrl: BASE,
  columns: ['profile'],
  verify: verifySwiggy,
  openLogin: async (page) => {
    await page.goto(BASE);
    await page.wait(2);
    const result = await page.evaluate(buildOpenLogin());
    if (!result?.opened) throw new Error(`Swiggy login did not open: ${result?.detail || 'unknown reason'}`);
  },
});

export const __test__ = { buildIdentityProbe, buildOpenLogin };