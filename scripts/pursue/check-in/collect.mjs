import { readClaude, readGoal, readLeaves } from './doctrine.mjs';
import { readGitHub } from './github.mjs';
import { readLeases, readWaiters } from './hardware.mjs';
import { readImperium } from './imperium.mjs';
import { sourceRecord } from './records.mjs';
import { updateSnapshot } from './snapshot.mjs';
import { err } from '../result.mjs';

const FILE_READERS = {
  goal: readGoal, leaves: readLeaves, claude: readClaude, imperium: readImperium,
  leases: readLeases, waiters: readWaiters,
};

function readSource(reader, input, now) {
  try {
    return reader(input, now);
  } catch {
    return err('unreadable');
  }
}

/** Collect bounded observations and publish the session's snapshot. */
export function collect(input, env, { clock = Date.now, launch } = {}) {
  return updateSnapshot(input, async () => {
    const github = readGitHub(input, env, clock, launch);
    const files = Object.entries(FILE_READERS).map(([key, reader]) => {
      const now = clock();
      return [key, sourceRecord(readSource(reader, input, now), now)];
    });
    const gh = await github;
    const at = clock();
    const sources = Object.fromEntries([...files, ...Object.entries(gh).map(([key, result]) => [key, sourceRecord(result, at)])]);
    return { schema: 'doctrine-pursue-checkin/1', session: input.session, at, silentAfterMin: input.silentAfterMin, sources };
  });
}
