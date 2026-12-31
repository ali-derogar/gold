'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, Download, Share, Smartphone } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type InstallResult = 'accepted' | 'dismissed' | 'unavailable';
interface InstallState {
  canInstall: boolean;
  installed: boolean;
  isIOS: boolean;
  install: () => Promise<InstallResult>;
}

const InstallContext = createContext<InstallState | null>(null);

export function InstallProvider({ children }: { children: ReactNode }) {
  const promptEvent = useRef<BeforeInstallPromptEvent | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const media = window.matchMedia?.('(display-mode: standalone)');
    const updateInstalled = () => setInstalled(Boolean(media?.matches || (navigator as Navigator & { standalone?: boolean }).standalone));
    setIsIOS(/iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
    updateInstalled();

    const onPrompt = (event: Event) => {
      event.preventDefault();
      promptEvent.current = event as BeforeInstallPromptEvent;
      setCanInstall(true);
    };
    const onInstalled = () => {
      promptEvent.current = null;
      setCanInstall(false);
      setInstalled(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    media?.addEventListener?.('change', updateInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      media?.removeEventListener?.('change', updateInstalled);
    };
  }, []);

  const install = useCallback(async (): Promise<InstallResult> => {
    const event = promptEvent.current;
    if (!event) return 'unavailable';
    promptEvent.current = null;
    setCanInstall(false);
    try {
      await event.prompt();
      return (await event.userChoice).outcome;
    } catch {
      return 'unavailable';
    }
  }, []);

  return <InstallContext.Provider value={{ canInstall, installed, isIOS, install }}>{children}</InstallContext.Provider>;
}

function useInstall() {
  const state = useContext(InstallContext);
  if (!state) throw new Error('Missing install provider');
  return state;
}

export function InstallPageContent() {
  const { canInstall, installed, isIOS, install } = useInstall();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('');
  const [showManual, setShowManual] = useState(false);
  const iosGuide = useRef<HTMLElement>(null);

  const onInstall = async () => {
    if (isIOS) {
      iosGuide.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      iosGuide.current?.focus();
      setMessage('برای نصب روی آیفون یا آیپد، مراحل زیر را در Safari انجام دهید.');
      return;
    }
    setWorking(true);
    const result = await install();
    setWorking(false);
    if (result === 'accepted') setMessage('درخواست نصب پذیرفته شد. پس از تکمیل، آیکون ZARRIN روی دستگاه شما ظاهر می‌شود.');
    else if (result === 'dismissed') setMessage('نصب انجام نشد. هر زمان خواستید می‌توانید دوباره از منوی مرورگر اقدام کنید.');
    else {
      setShowManual(true);
      setMessage('درخواست نصب خودکار در این مرورگر در دسترس نیست؛ از منوی مرورگر اقدام کنید.');
    }
  };

  return (
    <div className="install-content">
      <section className="install-panel" aria-labelledby="install-title">
        <div className="install-preview">
          <img src="/icons/zarrin-192.png" width="96" height="96" alt="آیکون برنامه ZARRIN" />
          <span>ZARRIN</span>
          <small>فروشگاه در صفحهٔ اصلی شما</small>
        </div>
        <div className="install-panel-copy">
          <span className="eyebrow">ZARRIN / ON YOUR PHONE</span>
          <h2 id="install-title">یک لمس تا فروشگاه</h2>
          <p>ZARRIN را روی صفحهٔ اصلی دستگاهت اضافه کن تا هر بار مستقیم وارد فروشگاه شوی.</p>
          <button className="btn install-button" type="button" onClick={onInstall} disabled={installed || working}>
            <Download size={19} />
            {installed ? 'برنامه نصب شده است' : working ? 'در حال بررسی نصب…' : 'نصب کردن'}
            <ArrowLeft size={17} />
          </button>
          {canInstall && !installed && !isIOS && <small className="install-ready">مرورگر شما برای نصب آماده است.</small>}
          {message && <p className="install-feedback" role="status" aria-live="polite">{message}</p>}
        </div>
      </section>

      <section className="install-guide" ref={iosGuide} tabIndex={-1} aria-labelledby="ios-install-title">
        <div className="install-guide-heading">
          <span className="install-guide-icon"><Smartphone size={25} /></span>
          <div><span className="eyebrow">IPHONE / IPAD</span><h2 id="ios-install-title">نصب در iOS</h2></div>
        </div>
        <p>در آیفون و آیپد، نصب از داخل Safari انجام می‌شود:</p>
        <ol>
          <li>این صفحه را در <strong>Safari</strong> باز کن.</li>
          <li>روی دکمهٔ <strong>اشتراک‌گذاری</strong> <Share size={17} aria-label="نماد اشتراک‌گذاری" /> بزن.</li>
          <li>گزینهٔ <strong dir="ltr">Add to Home Screen</strong> (افزودن به صفحهٔ اصلی) را انتخاب کن و سپس <strong>Add</strong> را بزن.</li>
        </ol>
      </section>

      {showManual && (
        <section className="install-guide install-manual" aria-labelledby="manual-install-title">
          <div className="install-guide-heading">
            <span className="install-guide-icon"><Check size={25} /></span>
            <h2 id="manual-install-title">نصب از منوی مرورگر</h2>
          </div>
          <p>در اندروید، منوی مرورگر (سه‌نقطه) را باز کن و «نصب برنامه» یا «Add to Home Screen» را بزن. در رایانه، از نماد نصب کنار نوار آدرس یا گزینهٔ نصب در منوی مرورگر استفاده کن.</p>
        </section>
      )}
    </div>
  );
}
