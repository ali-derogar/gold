'use client';

import { useEffect } from 'react';

export function StoreMotion() {
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('.storefront-shell');
    const skipReveal = window.matchMedia?.('(max-width: 767px), (prefers-reduced-motion: reduce)').matches;
    if (!shell || skipReveal || !('IntersectionObserver' in window)) return;
    const elements = [...shell.querySelectorAll<HTMLElement>('.street-reveal')];
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('street-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px 40px 0px' });
    elements.forEach(element => observer.observe(element));
    shell.classList.add('street-motion-ready');
    return () => { observer.disconnect(); shell.classList.remove('street-motion-ready'); };
  }, []);
  return null;
}
