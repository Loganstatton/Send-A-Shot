// The Support form's topics, in a module the browser can load (lib/support.ts uses the database).
export const SUPPORT_TOPICS = {
  account: 'My account or signing in',
  report: 'Report a player, post or artist',
  artist: 'I’m an artist',
  data: 'My data (see, correct or delete it)',
  bug: 'Something isn’t working',
  other: 'Something else',
} as const;
export type SupportTopic = keyof typeof SUPPORT_TOPICS;
