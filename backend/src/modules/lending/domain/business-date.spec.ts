import { describe, expect, it } from 'vitest';
import { formatDay, formatDayEthiopic, isoToDay } from './business-date.js';

describe('message dates', () => {
  it('reads in English for the English SMS', () => {
    expect(formatDay(isoToDay('2026-11-30'))).toBe('30 Nov 2026');
  });

  it('reads in the Ethiopian calendar for the Amharic SMS', () => {
    expect(formatDayEthiopic(isoToDay('2026-11-30'))).toBe('21 ኅዳር 2019 ዓ.ም.');
    expect(formatDayEthiopic(isoToDay('2026-12-23'))).toBe('14 ታኅሣሥ 2019 ዓ.ም.');
  });

  it('shows a dash when there is no date', () => {
    expect(formatDayEthiopic(null)).toBe('—');
  });
});
