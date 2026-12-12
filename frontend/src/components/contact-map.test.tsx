import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { ContactMap } from './contact-map';
import { ContactPage } from './contact-page';
import { Footer } from './footer';
import type { Store } from '@/lib/types';

vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: PropsWithChildren<{ href: string }>) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock('./contact-form', () => ({ ContactForm: () => null }));

afterEach(() => {
  cleanup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
});

const store = {
  id: 'store', name: 'گالری زرین', logo: '', about: '', instagram: '', address: '', support_phone: '',
} as Store;

describe('contact location and footer trust slot', () => {
  it('shows the selected location and copies its share link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const shareUrl = 'https://www.openstreetmap.org/?mlat=35.6892&mlon=51.389#map=17/35.6892/51.389';

    render(<ContactMap latitude={35.6892} longitude={51.389} mapUrl={shareUrl} />);

    expect(screen.getByTitle('موقعیت فروشگاه روی نقشه').getAttribute('src')).toContain('marker=35.6892');
    expect(screen.getByRole('link', { name: /بازکردن نقشه/ }).getAttribute('href')).toBe(shareUrl);
    fireEvent.click(screen.getByRole('button', { name: /کپی لینک نقشه/ }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(shareUrl));
    expect(await screen.findByText('لینک نقشه کپی شد.')).toBeTruthy();
  });

  it('provides the customer contact route and avoids an empty trust badge', () => {
    render(<Footer store={store} />);
    expect(screen.getByRole('link', { name: 'راه‌های ارتباطی' }).getAttribute('href')).toBe('/contact');
    expect(screen.queryByText('نماد اعتماد الکترونیکی')).toBeNull();
  });

  it('keeps the existing external map link for records without coordinates', () => {
    const legacyUrl = 'https://maps.google.com/?q=35.6892,51.389';
    render(<ContactPage data={{
      contact_info: {
        heading: 'تماس با ما', intro: '', address: 'تهران', phones: [], emails: [],
        working_hours: [], map_url: legacyUrl, map_latitude: null, map_longitude: null,
      },
      social_links: {},
    }} />);

    expect(screen.getByRole('link', { name: /نمایش روی نقشه/ }).getAttribute('href')).toBe(legacyUrl);
    expect(screen.queryByTitle('موقعیت فروشگاه روی نقشه')).toBeNull();
  });
});
