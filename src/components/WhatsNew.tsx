"use client";

import { ArrowUpCircle, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { APP_VERSION, fetchReleases, fmtReleaseDate, markSeen, RELEASES, releasesSince, REPO_URL, seenVersion, type Release } from "@/lib/releases";
import { store } from "@/lib/store";
import { applyUpdate, useWaitingUpdate } from "@/lib/update";
import { Button, Sheet } from "./ui";

/** Releases as a dusk.bot-style changelog: version, date, one-line summary, grouped bullets. */
export function ReleaseList({ releases }: { releases: Release[] }) {
  return (
    <ol className="space-y-6" data-testid="release-list">
      {releases.map((r) => (
        <li key={r.version} data-testid="release">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-[17px] font-bold">Version {r.version}</h3>
            <p className="shrink-0 text-[13px] text-muted">{fmtReleaseDate(r.date)}</p>
          </div>
          <p className="mt-0.5 text-[15px] text-ink-2">{r.title}</p>
          {r.groups.map((g) => (
            <div key={g.label} className="mt-3">
              <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{g.label}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-snug">
                {g.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </div>
          ))}
          {r.prs && r.prs.length > 0 && (
            <p className="mt-2 text-[13px] text-muted">
              Changes:{" "}
              {r.prs.map((n, i) => (
                <span key={n}>
                  {i > 0 && ", "}
                  <a className="underline" href={`${REPO_URL}/pull/${n}`} target="_blank" rel="noreferrer">
                    #{n}
                  </a>
                </span>
              ))}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** What tapping Update does, in plain words. */
function WhatUpdateDoes() {
  return (
    <div className="rounded-2xl bg-field p-3 text-[14px] leading-snug" data-testid="update-explainer">
      <p className="font-semibold">What happens when you tap Update</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-2">
        <li>The app reloads with the new version. It takes about a second.</li>
        <li>Everything you&apos;ve logged, including a workout in progress and its rest timer, is saved on this device first. Nothing is deleted.</li>
        <li>If you&apos;re signed in, syncing carries on as before.</li>
        <li>Not now? It installs by itself the next time you fully close and reopen the app.</li>
      </ul>
    </div>
  );
}

/** Banner while an update waits, with its notes and an Update button. */
export function UpdateBanner() {
  const waiting = useWaitingUpdate();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Release[] | null | undefined>(undefined);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    void fetchReleases().then((r) => live && setNotes(r ? releasesSince(r, APP_VERSION) : null));
    return () => {
      live = false;
    };
  }, [waiting]);
  if (!waiting || hidden) return null;
  const next = notes?.[0];
  return (
    <>
      <div className="mx-4 mt-3 flex items-center gap-3 rounded-3xl border border-line/60 bg-card p-3" role="status" data-testid="update-banner">
        <ArrowUpCircle size={22} className="shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold">{next ? `Update ready: version ${next.version}` : "An update is ready"}</p>
          <p className="truncate text-[13px] text-muted">{next ? next.title : "Tap to see what's new."}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
          See what&apos;s new
        </Button>
      </div>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={next ? `Update to version ${next.version}` : "Update Onyx"}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button
              onClick={() => {
                setOpen(false);
                setHidden(true);
              }}
            >
              Later
            </Button>
            <Button variant="primary" onClick={applyUpdate}>
              Update now
            </Button>
          </div>
        }
      >
        <div data-testid="update-sheet">
          <WhatUpdateDoes />
          <div className="mt-5">
            {notes === undefined ? (
              <p className="text-[14px] text-muted">Loading the release notes…</p>
            ) : notes && notes.length ? (
              <ReleaseList releases={notes} />
            ) : (
              <p className="text-[14px] text-muted">The release notes couldn&apos;t load. You can still update; they&apos;ll show once it&apos;s done.</p>
            )}
          </div>
        </div>
      </Sheet>
    </>
  );
}

/** Which releases to show once after updating; null when there's nothing new for this person. */
function unseenReleases(): Release[] | null {
  const seen = seenVersion();
  if (seen) return releasesSince(RELEASES, seen).length ? releasesSince(RELEASES, seen) : null;
  // No record: a new install sees nothing; someone who used the app before this existed sees the latest release.
  const d = store.get();
  return d.sessions.length || d.activities.length || d.profile.completedAt ? RELEASES.slice(0, 1) : null;
}

/** Shown once after the app updates. */
export function WhatsNewAfterUpdate() {
  // Rendered only on the client, once the app's data has loaded.
  const [list, setList] = useState<Release[] | null>(unseenReleases);
  useEffect(() => {
    if (!list) markSeen();
  }, [list]);
  const close = () => {
    markSeen();
    setList(null);
  };
  return (
    <Sheet open={!!list} onClose={close} title="What's new" footer={<Button variant="primary" className="w-full" onClick={close}>Got it</Button>}>
      <div data-testid="whats-new">
        <p className="mb-4 flex items-center gap-2 text-[14px] text-ink-2">
          <Sparkles size={16} aria-hidden="true" /> You&apos;re on version {APP_VERSION}.
        </p>
        {list && <ReleaseList releases={list} />}
      </div>
    </Sheet>
  );
}

/** The full changelog, opened from Settings. */
export function ChangelogSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} full title="What's new">
      <p className="mb-4 text-[14px] text-ink-2">Every release of Onyx, newest first. You&apos;re on version {APP_VERSION}.</p>
      <ReleaseList releases={RELEASES} />
    </Sheet>
  );
}
