import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InstallPageContent, InstallProvider } from './install';
import manifest from '@/app/manifest';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function renderInstall() {
  return render(<InstallProvider><InstallPageContent /></InstallProvider>);
}

describe('PWA installation', () => {
  it('publishes a standalone manifest with install icons', () => {
    const data = manifest();
    expect(data.display).toBe('standalone');
    expect(data.start_url).toBe('/');
    expect(data.icons?.map(icon => icon.sizes)).toEqual(['192x192', '512x512']);
  });

  it('opens the browser installation prompt when available', async () => {
    const user = userEvent.setup();
    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.defineProperties(event, {
      prompt: { value: prompt },
      userChoice: { value: Promise.resolve({ outcome: 'accepted' }) },
    });
    renderInstall();
    act(() => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByText('مرورگر شما برای نصب آماده است.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /نصب کردن/ }));
    expect(prompt).toHaveBeenCalledOnce();
    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('درخواست نصب پذیرفته شد'));
  });

  it('explains manual installation when the prompt is unavailable', async () => {
    const user = userEvent.setup();
    renderInstall();
    await user.click(screen.getByRole('button', { name: /نصب کردن/ }));
    expect(screen.getByRole('heading', { name: 'نصب از منوی مرورگر' })).toBeTruthy();
    expect(screen.getAllByText(/Add to Home Screen/).length).toBeGreaterThan(0);
  });

  it('shows the iOS steps and recognizes an installed app', async () => {
    const user = userEvent.setup();
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    renderInstall();
    await user.click(screen.getByRole('button', { name: /نصب کردن/ }));
    expect(screen.getByRole('heading', { name: 'نصب در iOS' })).toBeTruthy();
    expect(screen.getByText(/Add to Home Screen/)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Safari');
    act(() => { window.dispatchEvent(new Event('appinstalled')); });
    expect(screen.getByRole('button', { name: /برنامه نصب شده است/ }).hasAttribute('disabled')).toBe(true);
  });
});
