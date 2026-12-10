import type { Settings } from './ports/settings.port.js';

/**
 * The address people open the product at, for the links in e-mails. An
 * administrator sets it while the product runs ("mail.websiteUrl"); until they
 * do, it is the server's PUBLIC_APP_URL.
 */
export const WEBSITE_ADDRESS_SETTING = 'mail.websiteUrl';

/** What is wrong with a website address, or null: where the product is, not a page of it. */
export function websiteAddressIssue(value: string): string | null {
  if (!/^https?:\/\//i.test(value)) return 'Must start with http:// or https://';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Not a valid website address';
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    return 'Enter only the start of the address, such as https://lending.example.com';
  }
  return null;
}

/** The address e-mail links begin with, without a slash at the end. */
export async function websiteAddress(settings: Pick<Settings, 'string'>, serverAddress: string): Promise<string> {
  const own = (await settings.string(WEBSITE_ADDRESS_SETTING)).trim();
  return (own || serverAddress).replace(/\/$/, '');
}
