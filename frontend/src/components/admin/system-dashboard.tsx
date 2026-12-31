'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Activity, AlertTriangle, Box, CheckCircle2, CircleHelp, Cpu, Database, HardDrive, MemoryStick, Network, RefreshCw, Save, Server, ShieldAlert, WifiOff } from 'lucide-react';
import { api } from '@/lib/api';
import { money } from '@/lib/types';
import { ErrorState, Loading, useLoad } from '@/components/ui';
import { AdminStatusBadge, type AdminStatusTone } from './status-badge';

type SourceStatus = 'ok' | 'stale' | 'partial' | 'unavailable';
const systemStatuses = {
  ok: { label: 'فعال', tone: 'success' },
  up: { label: 'فعال', tone: 'success' },
  down: { label: 'قطع', tone: 'danger' },
  stale: { label: 'نمونه قدیمی', tone: 'warning' },
  partial: { label: 'ناقص', tone: 'warning' },
  unavailable: { label: 'ناموجود', tone: 'neutral' },
} satisfies Record<SourceStatus | 'up' | 'down', { label: string; tone: AdminStatusTone }>;
type ResourceValue = { value: number | null; sampled_at?: number | null; status?: SourceStatus };
type SystemMetrics = {
  sampled_at: string | null;
  sources: Record<string, { status: SourceStatus }>;
  host: {
    status: 'ok' | 'stale' | 'unavailable';
    cpu: ResourceValue; memory: ResourceValue; disk: ResourceValue;
    memory_used_bytes: ResourceValue; memory_total_bytes: ResourceValue;
    disk_used_bytes: ResourceValue; disk_total_bytes: ResourceValue;
    network_rx: ResourceValue; network_tx: ResourceValue;
  };
  containers: { name: string; cpu?: number | null; memory_bytes?: number | null; network_rx?: number | null; network_tx?: number | null; disk_io?: number | null }[];
  services: { name: string; status: 'up' | 'down' | 'stale' | 'unavailable'; target: string }[];
  storage: { status: 'ok' | 'stale' | 'unavailable'; bytes: number | null; objects: number | null };
  database: { status: 'ok' | 'unavailable'; data_size_bytes: number | null; storage_size_bytes: number | null; collections: number | null; objects: number | null };
  alerts: { level: 'critical' | 'warning'; title: string; value?: number }[];
  thresholds: Thresholds | null;
};
type Thresholds = {
  cpu_warning: number; cpu_critical: number;
  memory_warning: number; memory_critical: number;
  disk_warning: number; disk_critical: number; low_stock: number;
};
type HistoryData = {
  range: string;
  start: number;
  end: number;
  step: number;
  series: Record<string, { status: 'ok' | 'unavailable'; points: { time: number; value: number }[] }>;
};

const thresholdFields: { key: keyof Thresholds; label: string; unit: string }[] = [
  { key: 'cpu_warning', label: 'هشدار CPU', unit: '٪' },
  { key: 'cpu_critical', label: 'بحرانی CPU', unit: '٪' },
  { key: 'memory_warning', label: 'هشدار RAM', unit: '٪' },
  { key: 'memory_critical', label: 'بحرانی RAM', unit: '٪' },
  { key: 'disk_warning', label: 'هشدار دیسک', unit: '٪' },
  { key: 'disk_critical', label: 'بحرانی دیسک', unit: '٪' },
  { key: 'low_stock', label: 'هشدار کمبود موجودی', unit: 'عدد' },
];

const historyCharts = [
  { key: 'cpu', title: 'پردازنده', percent: true },
  { key: 'memory', title: 'حافظهٔ رم', percent: true },
  { key: 'disk', title: 'فضای دیسک', percent: true },
  { key: 'network_rx', title: 'ترافیک دریافتی', percent: false },
  { key: 'network_tx', title: 'ترافیک ارسالی', percent: false },
];

export function SystemDashboard() {
  const metrics = useLoad<SystemMetrics>('/admin/system/metrics');
  const [range, setRange] = useState<'1h' | '24h'>('1h');
  const history = useLoad<HistoryData>(`/admin/system/history?range=${range}`);
  const historyData = history.data;
  const [draft, setDraft] = useState<Thresholds | null>(null);
  const thresholds = draft ?? metrics.data?.thresholds;
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const hostStatus = metrics.data?.host.status;
  const liveStatus = metrics.error ? (metrics.data ? 'دریافت نمونهٔ تازه انجام نشد' : 'پایش در دسترس نیست')
    : !metrics.data ? 'در حال اتصال'
      : hostStatus === 'unavailable' ? 'منبع پایش در دسترس نیست'
        : hostStatus === 'stale' ? 'دادهٔ میزبان قدیمی است'
          : [metrics.data.host.cpu, metrics.data.host.memory, metrics.data.host.disk].some((item) => item.status !== 'ok') ? 'بخشی از دادهٔ میزبان در دسترس نیست'
            : 'پایش فعال';
  const healthKnown = !metrics.error && metrics.data?.thresholds != null &&
    Object.values(metrics.data.sources).every((source) => source.status === 'ok') &&
    metrics.data.services.every((service) => service.status === 'up') &&
    [metrics.data.host.cpu, metrics.data.host.memory, metrics.data.host.disk].every((item) => item.status === 'ok');

  useEffect(() => {
    if (metrics.loading) return;
    const timer = window.setTimeout(metrics.refresh, 30_000);
    return () => window.clearTimeout(timer);
  }, [metrics.loading, metrics.refresh]);
  useEffect(() => {
    if (history.loading) return;
    const timer = window.setTimeout(history.refresh, range === '1h' ? 30_000 : 120_000);
    return () => window.clearTimeout(timer);
  }, [history.loading, history.refresh, range]);

  async function saveThresholds(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const form = event.currentTarget;
    setSaving(true); setSaveMessage(''); setSaveError('');
    try {
      const saved = await api<Thresholds>('/admin/system/thresholds', { method: 'PATCH', body: JSON.stringify(draft) });
      metrics.setData((current) => current && { ...current, thresholds: saved });
      setDraft(null);
      form.dispatchEvent(new Event('admin:saved', { bubbles: true }));
      setSaveMessage('آستانه‌ها ذخیره شد.');
      metrics.refresh();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'ذخیرهٔ آستانه‌ها انجام نشد.');
    } finally { setSaving(false); }
  }

  return <div className="system-dashboard">
    <div className="system-dashboard-heading">
      <div><span className="eyebrow"><Activity size={14} /> پایش زندهٔ زیرساخت</span><h2>وضعیت سرور و سرویس‌ها</h2><p>نمونه‌برداری منابع میزبان و کانتینرها هر ۳۰ ثانیه.</p></div>
      <div className={`system-live ${liveStatus === 'پایش فعال' ? '' : 'is-stale'}`}><i />{liveStatus}{metrics.data?.sampled_at && <small>{new Date(metrics.data.sampled_at).toLocaleTimeString('fa-IR', { timeZone: 'Asia/Tehran' })}</small>}</div>
    </div>

    {metrics.loading && !metrics.data ? <Loading label="در حال اتصال به منابع پایش…" /> : metrics.error && !metrics.data ? <ErrorState message={metrics.error} retry={metrics.refresh} /> : metrics.data ? <>
      {metrics.error && <div className="system-stale-banner" role="status"><WifiOff size={17} /> دریافت تازه انجام نشد؛ اطلاعات زیر آخرین نمونهٔ موفق است.<button type="button" className="icon-button" onClick={metrics.refresh} disabled={metrics.loading} aria-label="تلاش دوباره برای دریافت وضعیت"><RefreshCw size={15} /></button></div>}
      {metrics.data.alerts.length > 0 && <section className="system-alert-stack" aria-label="هشدارهای فعال">{metrics.data.alerts.map((alert, index) => <div className={`system-alert ${alert.level}`} key={`${alert.title}-${index}`}>
        {alert.level === 'critical' ? <ShieldAlert size={18} /> : <AlertTriangle size={18} />}<span>{alert.title}</span>{alert.value !== undefined && <strong>{alert.value.toFixed(1)}٪</strong>}
      </div>)}</section>}
      {metrics.data.alerts.length === 0 && (healthKnown
        ? <div className="system-ok-banner"><CheckCircle2 size={17} /> هیچ هشدار فعالی ثبت نشده است.</div>
        : <div className="system-stale-banner"><CircleHelp size={17} /> اطلاعات پایش برای بررسی همهٔ هشدارها کامل نیست.</div>)}

      <div className="system-resource-grid">
        <ResourceCard label="CPU میزبان" value={metrics.data.host.cpu?.value} status={metrics.data.host.cpu?.status} icon={Cpu} tone="blue" note="میانگین بین دو نمونه" />
        <ResourceCard label="RAM میزبان" value={metrics.data.host.memory?.value} status={metrics.data.host.memory?.status} icon={MemoryStick} tone="violet" note={`${formatBytes(metrics.data.host.memory_used_bytes?.value)} از ${formatBytes(metrics.data.host.memory_total_bytes?.value)}`} />
        <ResourceCard label="فضای دیسک میزبان" value={metrics.data.host.disk?.value} status={metrics.data.host.disk?.status} icon={HardDrive} tone="amber" note={`${formatBytes(metrics.data.host.disk_used_bytes?.value)} از ${formatBytes(metrics.data.host.disk_total_bytes?.value)}`} />
        <article className={`system-resource-card system-network-card ${metrics.data.host.network_rx?.status === 'stale' || metrics.data.host.network_tx?.status === 'stale' ? 'is-stale' : ''}`}><div className="system-resource-title"><span>شبکهٔ میزبان</span><Network size={18} /></div>
          <strong>{formatRate(metrics.data.host.network_rx?.value)}<small>دریافت</small></strong><strong>{formatRate(metrics.data.host.network_tx?.value)}<small>ارسال</small></strong><span className="system-card-foot">{metrics.data.host.network_rx?.status === 'stale' || metrics.data.host.network_tx?.status === 'stale' ? 'نمونه قدیمی · ' : ''}نرخ لحظه‌ای · بایت بر ثانیه</span>
        </article>
      </div>

      <section className="system-history-panel admin-card">
        <div className="section-head"><div><h2>تاریخچهٔ منابع</h2><p className="dashboard-caption">روند مصرف میزبان در بازهٔ انتخابی</p></div>
          <div className="system-range-switch" aria-label="بازهٔ تاریخچه">{([['1h', '۱ ساعت'], ['24h', '۲۴ ساعت']] as const).map(([value, label]) => <button key={value} type="button" className={range === value ? 'active' : ''} onClick={() => setRange(value)} aria-pressed={range === value}>{label}</button>)}</div>
        </div>
        {history.error && historyData && <div className="system-stale-banner" role="status"><WifiOff size={16} /> تاریخچه به‌روز نشد؛ نمونه‌های قبلی نمایش داده می‌شوند.<button type="button" className="icon-button" onClick={history.refresh} disabled={history.loading} aria-label="تلاش دوباره برای دریافت تاریخچه"><RefreshCw size={15} /></button></div>}
        {historyData ? <div className="system-chart-grid">{historyCharts.map((chart) => <HistoryChart key={chart.key} title={chart.title} percent={chart.percent} series={historyData.series[chart.key]} start={historyData.start} end={historyData.end} step={historyData.step ?? (range === '1h' ? 30 : 120)} />)}</div>
          : history.loading ? <Loading label="در حال دریافت تاریخچه…" /> : <ErrorState message={history.error} retry={history.refresh} />}
      </section>

      <div className="system-dual-grid">
        <section className="admin-card system-service-panel"><div className="section-head"><div><h2>دسترس‌پذیری سرویس‌ها</h2><p className="dashboard-caption">سنجش HTTP و اتصال MongoDB</p></div><Server size={19} /></div>
          <div className="system-service-list">{metrics.data.services.map((service) => <div key={service.name} className="system-service-row">
            <strong>{service.name}</strong><code>{service.target}</code><StatusTag status={service.status} />
          </div>)}</div>
          <div className="system-source-row"><span>جمع‌آورندهٔ آمار منابع</span><StatusTag status={metrics.data.sources.sampler?.status} /></div>
        </section>

        <section className="admin-card system-storage-panel"><div className="section-head"><div><h2>پایگاه داده و رسانه</h2><p className="dashboard-caption">مصرف داده و فضای فایل‌ها</p></div><Database size={19} /></div>
          <div className="system-storage-grid">
            <div><span>MongoDB · داده</span><strong>{formatBytes(metrics.data.database.data_size_bytes)}</strong><small>{metrics.data.database.status === 'ok' ? `${money(metrics.data.database.collections || 0)} مجموعه · ${money(metrics.data.database.objects || 0)} سند` : 'منبع ناموجود'}</small><StatusTag status={metrics.data.database.status} /></div>
            <div><span>MongoDB · دیسک تخصیص‌یافته</span><strong>{formatBytes(metrics.data.database.storage_size_bytes)}</strong><small>فضای رزروشده برای پایگاه داده</small></div>
            <div><span>MinIO · حجم آبجکت‌ها</span><strong>{formatBytes(metrics.data.storage.bytes)}</strong><small>{metrics.data.storage.objects === null ? 'تعداد آبجکت نامشخص' : `${money(metrics.data.storage.objects)} فایل طبق آخرین آمار MinIO`}</small><StatusTag status={metrics.data.storage.status} /></div>
          </div>
        </section>
      </div>

      <section className="admin-card system-container-panel"><div className="section-head"><div><h2>مصرف کانتینرها</h2><p className="dashboard-caption">مصرف CPU، حافظه، نرخ خواندن و نوشتن دیسک و شبکه</p></div><StatusTag status={metrics.data.sources.containers?.status} /></div>
        {metrics.data.containers.length ? <div className="system-container-table" role="region" aria-label="آمار کانتینرها، قابل پیمایش افقی" tabIndex={0}><div className="system-container-head"><span>سرویس / کانتینر</span><span>CPU</span><span>حافظه</span><span>خواندن و نوشتن</span><span>دریافت</span><span>ارسال</span></div>
          {[...metrics.data.containers].sort((a, b) => (b.cpu || 0) - (a.cpu || 0)).map((container, index) => <div className="system-container-row" key={`${container.name}-${index}`}>
            <strong>{container.name}</strong><span>{container.cpu == null ? '—' : `${container.cpu.toFixed(1)}٪`}</span><span>{formatBytes(container.memory_bytes)}</span><span>{formatRate(container.disk_io)}</span><span>{formatRate(container.network_rx)}</span><span>{formatRate(container.network_tx)}</span>
          </div>)}</div> : <div className="system-unavailable"><CircleHelp size={18} /> متریک کانتینرها هنوز دریافت نشده است.</div>}
      </section>

      <section className="admin-card system-threshold-panel"><div className="section-head"><div><h2>آستانه‌های هشدار</h2><p className="dashboard-caption">هشدارها فقط در همین داشبورد نمایش داده می‌شوند.</p></div><AlertTriangle size={19} /></div>
        {thresholds ? <form className="system-threshold-form" onSubmit={saveThresholds}>
          {thresholdFields.map(({ key, label, unit }) => <label key={key}><span>{label}</span><div><input type="number" required min={key === 'low_stock' ? 0 : key.endsWith('critical') ? 2 : 1} max={key.endsWith('critical') ? 100 : key === 'low_stock' ? 1000 : 99} value={Number.isNaN(thresholds[key]) ? '' : thresholds[key]} disabled={saving} onChange={(event) => { setDraft({ ...thresholds, [key]: event.target.valueAsNumber }); setSaveMessage(''); setSaveError(''); }} /><small>{unit}</small></div></label>)}
          <div className="system-threshold-actions"><button className="btn" type="submit" disabled={saving || !draft}><Save size={16} />{saving ? 'در حال ذخیره…' : 'ذخیرهٔ آستانه‌ها'}</button>{saveMessage && <span className="system-save-success" role="status">{saveMessage}</span>}{saveError && <span className="system-save-error" role="alert">{saveError}</span>}</div>
        </form> : <p className="admin-note">آستانه‌ها در دسترس نیستند.</p>}
      </section>
    </> : null}
  </div>;
}

function ResourceCard({ label, value, note, icon: Icon, tone, status }: { label: string; value: number | null | undefined; note: string; icon: typeof Cpu; tone: string; status?: SourceStatus }) {
  const known = typeof value === 'number' && Number.isFinite(value);
  return <article className={`system-resource-card ${tone} ${status === 'stale' ? 'is-stale' : ''}`}><div className="system-resource-title"><span>{label}</span><Icon size={18} /></div>
    <strong>{known ? `${value.toFixed(1)}٪` : 'ناموجود'}</strong><div className="system-progress"><i style={{ width: `${known ? Math.min(100, Math.max(0, value)) : 0}%` }} /></div><small>{status === 'stale' ? 'نمونه قدیمی · ' : ''}{note}</small>
  </article>;
}

function HistoryChart({ title, series, percent, start, end, step }: { title: string; series?: HistoryData['series'][string]; percent: boolean; start: number; end: number; step: number }) {
  const points = series?.points || [];
  const max = percent ? 100 : Math.max(1, ...points.map((point) => point.value));
  const segments: { x: number; y: number }[][] = [];
  let previousTime = -Infinity;
  for (const point of points) {
    if (point.time - previousTime > step * 1.5) segments.push([]);
    segments.at(-1)?.push({
      x: (point.time - start) / Math.max(1, end - start) * 100,
      y: 100 - Math.max(0, Math.min(100, point.value / max * 100)),
    });
    previousTime = point.time;
  }
  const last = points.at(-1)?.value;
  const unit = percent ? '٪' : 'بایت/ثانیه';
  return <article className="system-chart-card"><div className="system-chart-head"><strong>{title}</strong><span>{series?.status === 'ok' && last !== undefined ? `${percent ? `${last.toFixed(1)}٪` : formatRate(last)}` : 'داده در دسترس نیست'}</span></div>
    {points.length ? <><svg className="system-sparkline" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`نمودار ${title}`}>{segments.map((segment, index) => segment.length === 1
      ? <circle key={index} cx={segment[0].x} cy={segment[0].y} r={1.2} fill="currentColor" />
      : <polyline key={index} points={segment.map(({ x, y }) => `${x},${y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
    )}</svg><small>{money(points.length)} نمونه · {unit}</small></> : <div className="system-chart-empty"><CircleHelp size={17} /> منبع پایش در دسترس نیست یا هنوز داده‌ای نرسیده است.</div>}
  </article>;
}

function StatusTag({ status = 'unavailable' }: { status?: keyof typeof systemStatuses }) {
  return <AdminStatusBadge {...systemStatuses[status]} />;
}

function formatBytes(input: number | null | undefined) {
  if (input === null || input === undefined || !Number.isFinite(input)) return 'ناموجود';
  if (input === 0) return '۰ بایت';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log(Math.abs(input)) / Math.log(1024))));
  return `${(input / 1024 ** index).toLocaleString('fa-IR', { maximumFractionDigits: 1 })} ${units[index]}`;
}

function formatRate(input: number | null | undefined) {
  if (input === null || input === undefined || !Number.isFinite(input)) return 'ناموجود';
  return `${formatBytes(input)}/s`;
}
