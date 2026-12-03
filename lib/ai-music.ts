// AI-generated music channels don't belong on NEXT (it's about real emerging artists). Many say so openly — in the
// channel description, the video title or description, tags, or YouTube's own "altered or synthetic content"
// disclosure — even when the channel name doesn't (lib/youtube-momentum.ts already catches "AI" in the name).
// This reads all of those. Returns the first reason found, or null.
export type AiSignals = {
  channelTitle?: string;
  channelDescription?: string;
  videoTitle?: string;
  videoDescription?: string;
  tags?: string[];
  containsSyntheticMedia?: boolean;
};

const TOOLS = /\b(suno|udio|riffusion|mubert|boomy|soundraw|aiva|soundful|beatoven|loudly|musicgpt|voicify|elevenlabs)\b/i;
const PHRASES = [
  /\bai[\s-]*(generated|made|created|produced|composed|music|songs?|tracks?|covers?|artists?|singers?|bands?|vocals?|voices?|rapper|band|album|ep|remix|version)\b/i,
  /\b(generated|made|created|produced|composed|written|performed|sung)\s+(with|by|using|via|through)\s+(an?\s+)?(ai|a\.i\.|artificial intelligence)\b/i,
  /\bartificial intelligence\b/i,
  /#ai\w*/i,
  /\b(virtual|synthetic|digital)\s+(artist|singer|vocalist|idol|voice|vocals)\b/i,
  /\bnot\s+a\s+real\s+(person|artist|singer|band)\b/i,
];
// "AI" on its own, in capitals, as a word — not "Ai" in a name, not "said".
const STANDALONE_AI = /(^|[^A-Za-z])(AI|A\.I\.)([^A-Za-z]|$)/;

export function aiGeneratedReason(s: AiSignals): string | null {
  if (s.containsSyntheticMedia) return 'YouTube marks the video as altered or synthetic content';
  const fields: [string, string | undefined][] = [
    ['channel description', s.channelDescription], ['video title', s.videoTitle], ['video description', s.videoDescription],
    ['video tags', s.tags?.join(' , ')], ['channel name', s.channelTitle],
  ];
  for (const [where, text] of fields) {
    if (!text) continue;
    const t = text.normalize('NFKC');
    const tool = t.match(TOOLS);
    if (tool) return `mentions ${tool[0]} in the ${where}`;
    for (const re of PHRASES) { const m = t.match(re); if (m) return `“${m[0].trim()}” in the ${where}`; }
    if (where !== 'channel name' && STANDALONE_AI.test(t)) return `says “AI” in the ${where}`;
  }
  return null;
}
