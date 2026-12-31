'use client';

import { api } from '@/lib/api';
import type { MusicTrack } from '@/lib/types';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

function shuffle(ids: string[], previous?: string) {
  const queue = [...ids];
  for (let index = queue.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [queue[index], queue[swap]] = [queue[swap], queue[index]];
  }
  if (queue.length > 1 && queue[0] === previous) {
    const swap = 1 + Math.floor(Math.random() * (queue.length - 1));
    [queue[0], queue[swap]] = [queue[swap], queue[0]];
  }
  return queue;
}

function createPlayback(player: HTMLAudioElement) {
  let tracks = new Map<string, MusicTrack>();
  let queue: string[] = [];
  let current: MusicTrack | undefined;
  const failed = new Set<string>();
  let activation: AbortController | undefined;
  let playRequest = 0;

  function cancelActivation() {
    activation?.abort();
    activation = undefined;
  }

  function waitForActivation() {
    activation = new AbortController();
    const options = { capture: true, signal: activation.signal };
    const resume = () => { void play(); };
    for (const event of ['click', 'touchend', 'keydown']) {
      player.ownerDocument.addEventListener(event, resume, options);
    }
  }

  async function play() {
    const request = ++playRequest;
    cancelActivation();
    try {
      await player.play();
    } catch (error) {
      if (request !== playRequest) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        waitForActivation();
      } else if (!(error instanceof DOMException && error.name === 'AbortError')) {
        skipFailedTrack();
      }
    }
  }

  function stop() {
    current = undefined;
    playRequest++;
    cancelActivation();
    player.loop = false;
    if (player.hasAttribute('src')) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
  }

  function start(track: MusicTrack) {
    current = track;
    player.loop = tracks.size - failed.size === 1;
    if (player.getAttribute('src') === track.url) player.currentTime = 0;
    else player.src = track.url;
    void play();
  }

  function advance() {
    if (!queue.length) {
      queue = shuffle([...tracks.keys()].filter((id) => !failed.has(id)), current?.id);
    }
    const next = tracks.get(queue.shift() ?? '');
    if (next) start(next);
    else stop();
  }

  function skipFailedTrack() {
    if (!current) return;
    failed.add(current.id);
    advance();
  }

  player.addEventListener('ended', advance);
  player.addEventListener('error', skipFailedTrack);

  return {
    update(playlist: MusicTrack[]) {
      const nextTracks = new Map(playlist.map((track) => [track.id, track]));
      if (!current) {
        // A successful refresh can recover after every previous source failed.
        failed.clear();
        tracks = nextTracks;
        advance();
        return;
      }

      queue = queue.filter((id) => nextTracks.has(id));
      const added = [...nextTracks.values()].filter(({ id, url }) =>
        id !== current?.id && (failed.has(id) || tracks.get(id)?.url !== url) && !queue.includes(id),
      );
      failed.clear();
      queue.push(...shuffle(added.map(({ id }) => id)));
      tracks = nextTracks;

      const updated = tracks.get(current.id);
      if (!updated) advance();
      else if (updated.url !== current.url) start(updated);
      else player.loop = tracks.size - failed.size === 1;
    },
    dispose() {
      player.removeEventListener('ended', advance);
      player.removeEventListener('error', skipFailedTrack);
      stop();
    },
  };
}

export function StoreMusic() {
  const pathname = usePathname();
  const audio = useRef<HTMLAudioElement>(null);
  const playback = useRef<ReturnType<typeof createPlayback> | null>(null);

  useEffect(() => {
    if (!audio.current) return;
    const player = createPlayback(audio.current);
    playback.current = player;
    return () => {
      playback.current = null;
      player.dispose();
    };
  }, []);

  useEffect(() => {
    let request: AbortController | undefined;
    const refreshPlaylist = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      api<MusicTrack[]>('/music', { signal: controller.signal })
        .then((playlist) => {
          if (!controller.signal.aborted) playback.current?.update(playlist);
        })
        .catch(() => {
          // Keep playing the last available list if a refresh fails.
        });
    };
    refreshPlaylist();
    window.addEventListener('online', refreshPlaylist);
    return () => {
      window.removeEventListener('online', refreshPlaylist);
      request?.abort();
    };
  }, [pathname]);

  return <audio ref={audio} hidden preload="none" />;
}
