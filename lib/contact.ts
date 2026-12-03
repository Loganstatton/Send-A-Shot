// How players reach the people running NEXT. SUPPORT_EMAIL (Render → Environment) is shown on the Privacy Policy,
// the Terms and in the footer once it's set; until then the in-app feedback form is the contact route.
export function supportEmail(): string | null {
  const v = process.env.SUPPORT_EMAIL?.trim();
  return v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}
