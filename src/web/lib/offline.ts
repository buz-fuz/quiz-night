import type { TeamSummary } from "../../shared/protocol";

/**
 * Before locking a round: teams whose phone is offline (dropped off the Wi-Fi, screen off, battery
 * dead). Anything they typed since dropping off hasn't reached the server yet; it is sent as soon
 * as the phone reconnects, but not once the round is locked. Null when every team is connected.
 */
export function offlineWarning(teams: TeamSummary[]): string | null {
  const off = teams.filter((t) => !t.connected).map((t) => t.name);
  if (!off.length) return null;
  const names = off.length <= 3 ? off.join(", ") : `${off.slice(0, 3).join(", ")} and ${off.length - 3} more`;
  return `${off.length === 1 ? "1 team is" : `${off.length} teams are`} offline (${names}). Anything typed since their phone dropped off won't count once the round is locked: get them back on first if you can.`;
}
