"use client";

// S853: the two browser pieces of the partner course. NoSkipVideo plays a how-to
// video without forward seeking or speed-up; LessonFinish counts down the
// lesson's minimum time before its button works. The server checks the time
// again (lib/partner-course canCompleteLesson), so this is only for the person.

import { useEffect, useRef, useState } from "react";

export function NoSkipVideo({ src, poster, title }: { src: string; poster: string; title: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const maxSeen = useRef(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const onTime = () => {
      if (!v.seeking && v.currentTime > maxSeen.current && v.currentTime - maxSeen.current < 2) {
        maxSeen.current = v.currentTime;
      }
    };
    const onSeeking = () => {
      if (v.currentTime > maxSeen.current + 0.5) v.currentTime = maxSeen.current;
    };
    const onRate = () => {
      if (v.playbackRate > 1) v.playbackRate = 1;
    };
    const onEnded = () => setDone(true);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("seeking", onSeeking);
    v.addEventListener("ratechange", onRate);
    v.addEventListener("ended", onEnded);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("seeking", onSeeking);
      v.removeEventListener("ratechange", onRate);
      v.removeEventListener("ended", onEnded);
    };
  }, []);

  return (
    <figure className="space-y-1">
      <video
        ref={ref}
        className="aspect-video w-full rounded-lg border border-slate-200 bg-slate-100"
        src={src}
        poster={poster}
        controls
        controlsList="nodownload noplaybackrate"
        disablePictureInPicture
        playsInline
        preload="metadata"
      />
      <figcaption className="flex items-center justify-between text-xs text-slate-500">
        <span>{title}</span>
        <span>{done ? "Watched" : "You can't skip ahead"}</span>
      </figcaption>
    </figure>
  );
}

export function LessonFinish({ waitSeconds, disabledReason }: { waitSeconds: number; disabledReason: string | null }) {
  const [left, setLeft] = useState(Math.max(0, waitSeconds));
  useEffect(() => {
    if (left <= 0) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [left]);
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, "0");
  const blocked = left > 0 || !!disabledReason;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="submit"
        disabled={blocked}
        className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
      >
        Finish lesson
      </button>
      {left > 0 ? (
        <span className="text-sm text-slate-500">
          Opens in {mm}:{ss}
        </span>
      ) : disabledReason ? (
        <span className="text-sm text-slate-500">{disabledReason}</span>
      ) : null}
    </div>
  );
}
