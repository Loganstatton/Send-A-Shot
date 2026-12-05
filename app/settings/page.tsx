import SettingsForm from '@/components/SettingsForm';
import { requireUser } from '@/lib/auth';
import { getGenreOptions, getGenrePrefs } from '@/lib/genre-prefs';
import { getMutedArtists } from '@/lib/db';
import { emailConfigured } from '@/lib/email';
import { getBlockedUsers } from '@/lib/profile-social';
import BlockedList from '@/components/BlockedList';

export const metadata = { title: 'Settings' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const user = await requireUser();
  const [genreOptions, genrePrefs, mutedArtists, blocked] = await Promise.all([getGenreOptions(), getGenrePrefs(user.id), getMutedArtists(user.id), getBlockedUsers(user.id)]);
  return (
    <>
      <SettingsForm user={user} genreOptions={genreOptions} genrePrefs={genrePrefs} mutedArtists={mutedArtists} emailEnabled={emailConfigured()} />
      <BlockedList initial={blocked.map((b) => ({ id: b.id, name: b.name }))} />
    </>
  );
}
