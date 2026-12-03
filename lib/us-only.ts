// NEXT lists American artists only for now (the owner's call, Dec 2026). The source is the country a YouTube channel
// gives on its About page (ISO code). Many artists leave it blank, so "not listed" is allowed through to a person to
// judge, and only a channel that names another country is left out.
export const LISTED_COUNTRY = 'US';
export function isUsOrUnknown(country: string | null | undefined): boolean {
  return !country || country.toUpperCase() === LISTED_COUNTRY;
}
export function countryLabel(code: string | null | undefined): string {
  if (code == null) return 'Not checked';
  if (code === '') return 'Not listed';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
