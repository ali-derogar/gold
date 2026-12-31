import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { StoreMusic } from './music';

const navigation = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }));

const first = { id: 'one', title: 'ترانه اول', url: '/api/music/one/content' };
const second = { id: 'two', title: 'ترانه دوم', url: '/api/music/two/content' };
const third = { id: 'three', title: 'ترانه سوم', url: '/api/music/three/content' };

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  navigation.pathname = '/';
});

it('autoplays a shuffled cycle without controls and avoids repeats between cycles', async () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([first, second, third]))));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

  const { container } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(player.hidden).toBe(true);
  expect(player.controls).toBe(false);
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(player.getAttribute('src')).toBe(second.url);

  fireEvent.ended(player);
  expect(player.getAttribute('src')).toBe(third.url);
  fireEvent.ended(player);
  expect(player.getAttribute('src')).toBe(first.url);

  random.mockReturnValueOnce(0.99).mockReturnValueOnce(0.99);
  fireEvent.ended(player);
  expect(player.getAttribute('src')).toBe(second.url);
  expect(play).toHaveBeenCalledTimes(4);
});

it.each([
  ['click', () => fireEvent.click(document.body)],
  ['touch', () => fireEvent.touchEnd(document.body)],
  ['keyboard', () => fireEvent.keyDown(document.body, { key: 'Enter' })],
] as const)('retries blocked autoplay on %s and removes the interaction listeners after playback starts', async (_, interact) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([first]))));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new DOMException('Autoplay blocked', 'NotAllowedError'))
    .mockResolvedValue(undefined);

  const { container } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
  expect(player.loop).toBe(true);
  expect(player.getAttribute('src')).toBe(first.url);

  await act(async () => { interact(); });
  expect(play).toHaveBeenCalledTimes(2);
  expect(player.getAttribute('src')).toBe(first.url);
  interact();
  expect(play).toHaveBeenCalledTimes(2);
});

it('preserves playback across page changes and updates the queue when the playlist changes', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  let tracks = [first, second];
  const fetcher = vi.fn(async () => new Response(JSON.stringify(tracks)));
  vi.stubGlobal('fetch', fetcher);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

  const { container, rerender } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(player.getAttribute('src')).toBe(first.url));
  player.currentTime = 6;

  tracks = [first, third];
  navigation.pathname = '/shop';
  await act(async () => { rerender(<StoreMusic />); });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(container.querySelector('audio')).toBe(player);
  expect(player.getAttribute('src')).toBe(first.url);
  expect(player.currentTime).toBe(6);
  expect(play).toHaveBeenCalledTimes(1);

  fireEvent.ended(player);
  expect(player.getAttribute('src')).toBe(third.url);
  expect(play).toHaveBeenCalledTimes(2);

  tracks = [first];
  navigation.pathname = '/about';
  rerender(<StoreMusic />);
  await waitFor(() => expect(player.getAttribute('src')).toBe(first.url));
  expect(play).toHaveBeenCalledTimes(3);
  expect(player.loop).toBe(true);

  tracks = [];
  navigation.pathname = '/contact';
  rerender(<StoreMusic />);
  await waitFor(() => expect(player.hasAttribute('src')).toBe(false));
  expect(play).toHaveBeenCalledTimes(3);
});

it('skips broken tracks, ignores stale play failures and stops trying when all tracks fail', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([first, second]))));
  let rejectFirst!: (reason: DOMException) => void;
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectFirst = reject; }))
    .mockResolvedValue(undefined);

  const { container } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(player.getAttribute('src')).toBe(first.url));
  fireEvent.error(player);
  expect(player.getAttribute('src')).toBe(second.url);

  await act(async () => { rejectFirst(new DOMException('Invalid source', 'NotSupportedError')); });
  expect(player.getAttribute('src')).toBe(second.url);
  fireEvent.error(player);
  expect(player.hasAttribute('src')).toBe(false);
  fireEvent.click(document.body);
  expect(play).toHaveBeenCalledTimes(2);
});

it('retries a failed track after a successful refresh without interrupting playback', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([first, second]))));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

  const { container, rerender } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(player.getAttribute('src')).toBe(first.url));
  fireEvent.error(player);
  expect(player.getAttribute('src')).toBe(second.url);
  expect(player.loop).toBe(true);
  player.currentTime = 6;

  navigation.pathname = '/shop';
  await act(async () => { rerender(<StoreMusic />); });
  expect(player.getAttribute('src')).toBe(second.url);
  expect(player.currentTime).toBe(6);
  expect(player.loop).toBe(false);
  expect(play).toHaveBeenCalledTimes(2);

  fireEvent.ended(player);
  expect(player.getAttribute('src')).toBe(first.url);
  expect(play).toHaveBeenCalledTimes(3);
});

it('recovers the playlist when the browser reconnects without requiring a page change', async () => {
  const fetcher = vi.fn()
    .mockRejectedValueOnce(new TypeError('Offline'))
    .mockResolvedValueOnce(new Response(JSON.stringify([first])));
  vi.stubGlobal('fetch', fetcher);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  const { container } = render(<StoreMusic />);
  const player = container.querySelector('audio')!;
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  expect(player.hasAttribute('src')).toBe(false);

  fireEvent(window, new Event('online'));
  await waitFor(() => expect(player.getAttribute('src')).toBe(first.url));
  expect(play).toHaveBeenCalledOnce();
});
