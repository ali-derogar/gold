'use client';
import { createClientId } from '@/lib/client-id';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

// Applied once to the admin shell: native validation, draft protection, and accessible dialogs.
export function AdminInteraction() {
  const path = usePathname();
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.admin-shell');
    if (!root) return;
    const drafts = new Set<HTMLFormElement>();
    const message = 'تغییرات ذخیره نشده‌اند. از این بخش خارج می‌شوید؟';
    const mark = (e: Event) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-admin-auxiliary]')) return;
      const form = target.closest('form');
      if (form) drafts.add(form);
    };
    const pending = () => [...drafts].some((f) => f.isConnected);
    const unload = (e: BeforeUnloadEvent) => {
      if (pending()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const click = (e: Event) => {
      const target = e.target as HTMLElement,
        a = target.closest('a');
      const button = target.closest('button');
      if (button?.matches('[data-draft-change]')) {
        const form = button.closest('form');
        if (form) drafts.add(form);
      }
      const modal = button?.closest('.modal');
      const closingForm = modal?.matches('form') ? (modal as HTMLFormElement) : null;
      const closesEditor =
        button?.matches('[aria-label="بستن"], [data-discard-draft]') ||
        button?.textContent?.trim() === 'انصراف';
      if (closesEditor && closingForm && drafts.has(closingForm)) {
        if (!window.confirm(message)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        drafts.delete(closingForm);
      }
      const leaving =
        button?.matches('[data-discard-draft]') ||
        (a &&
          a.target !== '_blank' &&
          !a.hasAttribute('download') &&
          a.getAttribute('href')?.startsWith('/') &&
          !a.getAttribute('href')?.includes('#'));
      if (leaving && pending()) {
        if (!window.confirm(message)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        drafts.clear();
      }
    };
    const submitting = new WeakSet<HTMLFormElement>();
    const auxiliaryKey = (e: KeyboardEvent) => {
      const field = e.target;
      if (e.key === 'Enter' && !e.isComposing && field instanceof HTMLInputElement && field.form &&
          ['text', 'search', 'number', 'email', 'tel', 'url'].includes(field.type) && field.closest('[data-admin-auxiliary]')) {
        e.preventDefault();
      }
    };
    const submit = (e: Event) => {
      const form = e.target as HTMLFormElement;
      if (submitting.has(form)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      submitting.add(form);
      queueMicrotask(() => submitting.delete(form));
    };
    const saved = (e: Event) => {
      const form = (e.target as HTMLElement).closest('form');
      if (form) drafts.delete(form);
    };
    const fieldErrors = new WeakMap<HTMLElement, HTMLElement>();
    const invalid = (e: Event) => {
      const field = e.target as HTMLInputElement,
        parent = field.parentElement;
      field.setAttribute('aria-invalid', 'true');
      if (!parent) return;
      let note = fieldErrors.get(field);
      if (!note) {
        note = document.createElement('small');
        note.className = 'field-error';
        note.id = 'field-error-' + createClientId();
        note.setAttribute('aria-hidden', 'true');
        parent.append(note);
        fieldErrors.set(field, note);
      }
      const validity = field.validity;
      note.textContent = validity.valueMissing
        ? 'این فیلد الزامی است.'
        : validity.tooShort
          ? 'متن واردشده کوتاه است.'
          : validity.patternMismatch
            ? 'قالب مقدار واردشده صحیح نیست.'
            : validity.rangeUnderflow || validity.rangeOverflow
              ? 'مقدار خارج از بازه مجاز است.'
              : validity.typeMismatch
                ? 'مقدار معتبر وارد کنید.'
                : field.validationMessage;
      const description = (field.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
      if (!description.includes(note.id)) description.push(note.id);
      field.setAttribute('aria-describedby', description.join(' '));
    };
    const corrected = (e: Event) => {
      const field = e.target as HTMLInputElement;
      const note = fieldErrors.get(field);
      if (!note || !field.validity.valid) return;
      field.removeAttribute('aria-invalid');
      const description = (field.getAttribute('aria-describedby') || '').split(' ').filter((id) => id && id !== note.id);
      if (description.length) field.setAttribute('aria-describedby', description.join(' '));
      else field.removeAttribute('aria-describedby');
      note.remove();
      fieldErrors.delete(field);
    };
    root.addEventListener('submit', submit, true);
    root.addEventListener('input', mark);
    root.addEventListener('change', mark);
    root.addEventListener('click', click, true);
    root.addEventListener('keydown', auxiliaryKey);
    root.addEventListener('admin:saved', saved);
    root.addEventListener('admin:changed', mark);
    root.addEventListener('input', corrected);
    root.addEventListener('invalid', invalid, true);
    window.addEventListener('beforeunload', unload);
    const navigation = (window as unknown as { navigation?: EventTarget }).navigation;
    const navigate = (event: Event) => {
      const { destination, downloadRequest } = event as Event & {
        destination?: { url: string };
        downloadRequest?: string | null;
      };
      if (!destination || typeof downloadRequest === 'string' || !event.cancelable || !pending()) return;
      const next = new URL(destination.url),
        current = new URL(window.location.href);
      if (
        next.pathname !== current.pathname ||
        ['ticket', 'message'].some((key) => next.searchParams.get(key) !== current.searchParams.get(key))
      ) {
        if (!window.confirm(message)) event.preventDefault();
        else drafts.clear();
      }
    };
    navigation?.addEventListener('navigate', navigate);

    return () => {
      root.removeEventListener('submit', submit, true);
      root.removeEventListener('input', mark);
      root.removeEventListener('change', mark);
      root.removeEventListener('click', click, true);
      root.removeEventListener('keydown', auxiliaryKey);
      root.removeEventListener('admin:saved', saved);
      root.removeEventListener('admin:changed', mark);
      root.removeEventListener('input', corrected);
      root.removeEventListener('invalid', invalid, true);
      window.removeEventListener('beforeunload', unload);
      navigation?.removeEventListener('navigate', navigate);
    };
  }, [path]);
  useEffect(() => {
    let active: HTMLElement | null = null;
    const returnFocus = new Map<HTMLElement, HTMLElement>();
    let previousBodyOverflow: string | null = null;
    const focusable = () =>
      active
        ? [
            ...active.querySelectorAll<HTMLElement>(
              'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
            ),
          ].filter((el) => {
            const style = window.getComputedStyle(el);
            return (
              style.display !== 'none' &&
              style.visibility !== 'hidden' &&
              !el.closest('[hidden], [aria-hidden="true"]')
            );
          })
        : [];
    const observe = () => {
      const modals = document.querySelectorAll<HTMLElement>('.admin-shell .overlay .modal');
      const last = modals[modals.length - 1] || null;
      if (last === active && (!last || last.isConnected)) return;
      const old = active;
      if (old && old !== last && !old.isConnected) {
        const target = returnFocus.get(old);
        returnFocus.delete(old);
        if (target?.isConnected) target.focus();
      }
      active = last;
      if (active) {
        if (previousBodyOverflow === null) previousBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const opening = !returnFocus.has(active);
        if (opening) returnFocus.set(active, document.activeElement as HTMLElement);
        active.setAttribute('role', 'dialog');
        active.setAttribute('aria-modal', 'true');
        active.setAttribute('tabindex', '-1');
        if (!active.hasAttribute('aria-label'))
          active.setAttribute('aria-label', active.querySelector('h3')?.textContent || 'ویرایش');
        if (opening) (focusable()[0] || active).focus();
      } else {
        if (previousBodyOverflow !== null) {
          document.body.style.overflow = previousBodyOverflow;
          previousBodyOverflow = null;
        }
        const target = [...returnFocus.values()].reverse().find((element) => element.isConnected);
        returnFocus.clear();
        target?.focus();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (!active?.isConnected) return;
      if (e.key === 'Escape') {
        const close = active.querySelector<HTMLButtonElement>('button[aria-label="بستن"]');
        if (close && !close.disabled) {
          e.preventDefault();
          close.click();
        }
      }
      if (e.key === 'Tab') {
        const all = focusable(),
          first = all[0],
          last = all.at(-1);
        if (!first || !last) {
          e.preventDefault();
          active.focus();
          return;
        }
        const outside = !active.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || outside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || outside)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('keydown', key);
    observe();
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', key);
      if (previousBodyOverflow !== null) document.body.style.overflow = previousBodyOverflow;
      const target = active ? returnFocus.get(active) : undefined;
      if (target?.isConnected) target.focus();
      active = null;
      returnFocus.clear();
    };
  }, []);
  return null;
}

export function markAdminDraft(field?: HTMLElement | null) {
  field?.closest('form')?.dispatchEvent(new Event('admin:changed', { bubbles: true }));
}
