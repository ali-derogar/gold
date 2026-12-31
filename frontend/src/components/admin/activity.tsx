'use client';
import { useStore } from '@/components/providers';
import { useLoad } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { createContext, useContext, useEffect, useRef, useState } from 'react';

type ActivitySection = 'orders' | 'support' | 'contact-messages' | 'reviews' | 'customers';
export type AdminActivityItem = { id: string; unread_version?: string };
const refreshInterval = 20_000;
export const AdminActivityRefresh = createContext(() => {});

export function useAdminActivityCounts() {
  const { data, refresh } = useLoad<Record<string, number>>('/admin/activity-counts');
  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = window.setInterval(refreshVisible, refreshInterval);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('focus', refreshVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('focus', refreshVisible);
    };
  }, [refresh]);
  return { data, refresh };
}

function markSeen(section: ActivitySection, id: string, version: string, signal: AbortSignal) {
  return api<void>(`/admin/activity/${section}/${encodeURIComponent(id)}/seen`, {
    method: 'POST', body: JSON.stringify({ version }), signal,
  });
}

function isOutdated(error: unknown) {
  return error instanceof ApiError && (error.status === 404 || error.status === 409);
}

export function useMarkAdminActivityOnView(section: ActivitySection, item?: AdminActivityItem, refreshList?: () => void) {
  const refresh = useContext(AdminActivityRefresh);
  const id = item?.id;
  const version = item?.unread_version;
  useEffect(() => {
    if (!id || !version) return;
    const controller = new AbortController();
    let pending = false;
    const send = async () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        await markSeen(section, id, version, controller.signal);
        if (!controller.signal.aborted) {
          refresh();
          refreshList?.();
        }
        stopRetrying();
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isOutdated(error)) {
          refresh();
          refreshList?.();
          stopRetrying();
        } else {
          pending = false;
        }
      }
    };
    const sendWhenVisible = () => { void send(); };
    const timer = window.setInterval(sendWhenVisible, refreshInterval);
    function stopRetrying() {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sendWhenVisible);
    }
    document.addEventListener('visibilitychange', sendWhenVisible);
    sendWhenVisible();
    return () => {
      controller.abort();
      stopRetrying();
    };
  }, [section, id, version, refresh, refreshList]);
}

export function MarkAdminActivitySeen({ section, item, onChange, disabled }: {
  section: ActivitySection;
  item: AdminActivityItem;
  onChange: () => void;
  disabled?: boolean;
}) {
  const refresh = useContext(AdminActivityRefresh);
  const { toast } = useStore();
  const { id, unread_version: version } = item;
  const [seenVersion, setSeenVersion] = useState<string>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  if (!version || version === seenVersion) return null;

  async function mark() {
    if (!version || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await markSeen(section, id, version, controller.signal);
      if (controller.signal.aborted) return;
      setSeenVersion(version);
      refresh();
      onChange();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isOutdated(error)) {
        refresh();
        onChange();
      }
      toast((error as Error).message, true);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <button type="button" className="btn outline small" disabled={disabled || busy} onClick={mark}>خواندم</button>;
}
