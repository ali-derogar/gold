import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { ContactMap } from './contact-map';
import { ContactPage } from './contact-page';
import { Footer } from './footer';
import type { AboutSection, Store } from '@/lib/types';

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
  id: 'store', name: 'zarrin', logo: '', about: '', instagram: '', address: '', support_phone: '',
} as Store;

describe('contact location and footer trust slot', () => {
  it('only renders active about sections selected for the footer', () => {
    const aboutSection = (id: string, title: string): AboutSection => ({
      id, type: 'text', label: title, is_active: true, sort_order: 0, created_at: '', updated_at: '',
      config: { title, body: '', image_url: '', caption: '', members: [] },
    });
    render(<Footer store={store} aboutSections={[
      aboutSection('page', 'فقط در صفحه درباره ما'),
      { ...aboutSection('footer', 'داستان فروشگاه'), show_in_footer: true },
      { ...aboutSection('hidden', 'بخش پنهان'), show_in_footer: true, is_active: false },
    ]} />);

    expect(screen.getByRole('heading', { name: 'داستان فروشگاه' })).toBeTruthy();
    expect(screen.queryByText('فقط در صفحه درباره ما')).toBeNull();
    expect(screen.queryByText('بخش پنهان')).toBeNull();
  });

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

  it('shows the eNamad seal and verification link when configured', () => {
    const { container, rerender } = render(<Footer store={store} />);
    expect(screen.getByText('نماد اعتماد الکترونیکی')).toBeTruthy();
    expect(container.querySelector('.street-footer-enamad')?.getAttribute('aria-label')).toBe('جایگاه نشان رسمی اینماد');

    const enamadUrl = 'https://trustseal.enamad.ir/?id=123&Code=test-code';
    rerender(<Footer store={{ ...store, enamad_url: enamadUrl }} />);

    const seal = screen.getByRole('img', { name: 'استعلام اینماد' });
    expect(seal.getAttribute('src')).toBe('https://trustseal.enamad.ir/logo.aspx?id=123&Code=test-code');
    expect(seal.getAttribute('referrerpolicy')).toBe('origin');
    expect(seal.getAttribute('code')).toBe('test-code');
    const link = screen.getByRole('link', { name: 'استعلام اینماد' });
    expect(link.getAttribute('href')).toBe(enamadUrl);
    expect(link.getAttribute('referrerpolicy')).toBe('origin');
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
