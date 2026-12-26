// The countries a service's status can be recorded for, and their names on a
// page. A country listed here is not a place where anything is offered: where
// each service stands in each place is in gsec_service_availability
// (src/db/gsec-public.ts). India first; the rest are the markets in the
// proposed price book (records kept privately).
export interface Country { code: string; name: string }

export const COUNTRIES: Country[] = [
  { code: 'IN', name: 'India' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'AU', name: 'Australia' },
  { code: 'BD', name: 'Bangladesh' },
  { code: 'CA', name: 'Canada' },
  { code: 'CH', name: 'Switzerland' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'LK', name: 'Sri Lanka' },
  { code: 'LU', name: 'Luxembourg' },
  { code: 'MC', name: 'Monaco' },
  { code: 'MY', name: 'Malaysia' },
  { code: 'NP', name: 'Nepal' },
  { code: 'QA', name: 'Qatar' },
  { code: 'SA', name: 'Saudi Arabia' },
  { code: 'SG', name: 'Singapore' },
  { code: 'US', name: 'United States' },
  { code: 'ZA', name: 'South Africa' },
];

export const countryName = (code: string) => COUNTRIES.find((c) => c.code === code)?.name ?? code;
export const isListedCountry = (code: string) => COUNTRIES.some((c) => c.code === code);
