// Code lists from the BSE StAR MF File Structures (Rev 4.8, April 2024), pages "Applicant Income",
// "Occupation", "Source of Wealth" and "Tax Status". Keys are the names our API uses for each choice; the
// values are what BSE expects in the client record. A choice with no entry here cannot be sent, so the
// coverage test in tests/bse/codes.test.ts fails if the app offers something BSE has no code for.
export const INCOME_CODE = {
  BELOW_1_LAKH: "31",
  "1_TO_5_LAKH": "32",
  "5_TO_10_LAKH": "33",
  "10_TO_25_LAKH": "34",
  "25_LAKH_TO_1_CRORE": "35",
  ABOVE_1_CRORE: "36",
} as const;

export const OCCUPATION_CODE = {
  BUSINESS: "01",
  SERVICE: "02",
  PROFESSIONAL: "03",
  AGRICULTURE: "04",
  RETIRED: "05",
  HOUSEWIFE: "06",
  STUDENT: "07",
  OTHER: "08",
} as const;

export const SOURCE_OF_WEALTH_CODE = {
  SALARY: "01",
  BUSINESS_INCOME: "02",
  GIFT: "03",
  ANCESTRAL_PROPERTY: "04",
  RENTAL_INCOME: "05",
  PRIZE_MONEY: "06",
  ROYALTY: "07",
  OTHER: "08",
} as const;

/** Tax status of the client. Only resident individuals are supported in the first release. */
export const TAX_STATUS_CODE = { INDIVIDUAL: "01" } as const;

/** Looks a code up, and refuses rather than guessing when there is none. */
export function codeFor<T extends Record<string, string>>(table: T, key: string, what: string): T[keyof T] {
  const code = (table as Record<string, string>)[key];
  if (!code) throw new Error(`BSE has no code for ${what} "${key}"`);
  return code as T[keyof T];
}
