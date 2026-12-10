import { websiteAddress, websiteAddressIssue } from './website-address.js';

describe('the website address e-mail links open', () => {
  const settings = (value: string) => ({ string: () => Promise.resolve(value) });

  it('is the one an administrator set, else the server’s own', async () => {
    await expect(websiteAddress(settings(''), 'http://localhost:3000')).resolves.toBe('http://localhost:3000');
    await expect(websiteAddress(settings('https://sme.nib.test'), 'http://localhost:3000')).resolves.toBe('https://sme.nib.test');
  });

  it('never ends with a slash, so a page can be added to it', async () => {
    await expect(websiteAddress(settings('https://sme.nib.test/'), 'http://localhost:3000')).resolves.toBe('https://sme.nib.test');
  });

  it.each(['https://sme.nib.test', 'https://sme.nib.test/', 'http://10.1.2.3:3000', 'http://localhost:3000'])(
    'may be %s',
    (value) => {
      expect(websiteAddressIssue(value)).toBeNull();
    },
  );

  it.each([
    ['sme.nib.test', /http:\/\/ or https:\/\//],
    ['localhost:3000', /http:\/\/ or https:\/\//],
    ['javascript:alert(1)', /http:\/\/ or https:\/\//],
    ['https://', /Not a valid/],
    ['https://sme nib.test', /Not a valid/],
    // A page copied from the browser: every link would be under it.
    ['https://sme.nib.test/admin/dashboard', /only the start/],
    ['https://sme.nib.test/?tab=email', /only the start/],
    ['https://user:secret@sme.nib.test', /only the start/],
  ])('may not be %s', (value, problem) => {
    expect(websiteAddressIssue(value)).toMatch(problem);
  });
});
