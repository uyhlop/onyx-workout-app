/**
 * Release notes, newest first. One source: public/releases.json is bundled
 * here and also served at /releases.json, so an older copy of the app can
 * read what the waiting update contains before installing it.
 */
import data from "../../public/releases.json";

export interface ReleaseGroup {
  label: string;
  items: string[];
}
export interface Release {
  version: string;
  date: string;
  title: string;
  groups: ReleaseGroup[];
  prs?: number[];
}

export const RELEASES: Release[] = data.releases;
/** The version of the code that is running. */
export const APP_VERSION = RELEASES[0].version;
export const REPO_URL = "https://github.com/uyhlop/onyx-workout-app";

/** Semver-ish comparison of "1.2.3" strings. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Releases after `version` (all of them when it is null), newest first. */
export function releasesSince(list: Release[], version: string | null): Release[] {
  return version ? list.filter((r) => compareVersions(r.version, version) > 0) : list;
}

/** Notes for a waiting update, read from the server; null when offline or unreadable. */
export async function fetchReleases(): Promise<Release[] | null> {
  try {
    const res = await fetch(`/releases.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as { releases?: Release[] };
    return Array.isArray(j.releases) && j.releases.every((r) => typeof r.version === "string" && Array.isArray(r.groups)) ? j.releases : null;
  } catch {
    return null;
  }
}

const SEEN_KEY = "onyx:seen-version";

export function seenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY) || null;
  } catch {
    return null;
  }
}

export function markSeen(version = APP_VERSION) {
  try {
    localStorage.setItem(SEEN_KEY, version);
  } catch {}
}

const dateFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const fmtReleaseDate = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
