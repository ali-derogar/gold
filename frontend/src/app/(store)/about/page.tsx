import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumb } from '@/components/ui';
import { galleryHeroAlt, galleryHeroImage } from '@/lib/gallery-images';
import { serverApi } from '@/lib/server';
import type { AboutSection, Store } from '@/lib/types';

export const metadata = { title: 'دربارهٔ گالری' };

function renderSection(section: AboutSection, index: number) {
  const { config } = section;
  if (section.type === 'text') return <section className={`about-copy-section ${index % 2 ? 'muted' : ''}`} key={section.id}><div>{config.title && <h2>{config.title}</h2>}{config.body && <p>{config.body}</p>}</div></section>;
  if (section.type === 'image' && config.image_url) return <figure className="about-image-section" key={section.id}><img src={config.image_url} alt={config.caption || section.label} loading="lazy" />{config.caption && <figcaption>{config.caption}</figcaption>}</figure>;
  if (section.type === 'statistics') return <section className="about-stat-section" key={section.id}>{config.title && <h2>{config.title}</h2>}<div className="about-stat-grid">{(config.values || []).map((stat, statIndex) => <div key={statIndex}><strong>{new Intl.NumberFormat('fa-IR').format(stat.value)}</strong><span>{stat.label}</span></div>)}</div></section>;
  if (section.type === 'team_members') return <section className="about-team-section" key={section.id}>{config.title && <h2>{config.title}</h2>}<div className="about-team-grid">{config.members.map((member, memberIndex) => <article key={memberIndex}><img src={member.image_url || '/placeholder.svg'} alt={member.name} loading="lazy" /><h3>{member.name}</h3>{member.role && <strong>{member.role}</strong>}{member.bio && <p>{member.bio}</p>}</article>)}</div></section>;
  return null;
}

export default async function Page() {
  const [content, store] = await Promise.all([
    serverApi<{ sections: AboutSection[] }>('/about'),
    serverApi<Store>('/store'),
  ]);
  return <main className="container page-content about-page">
    <Breadcrumb current="دربارهٔ گالری" />
    <header className="gold-about-hero">
      <div><h1>{store.name}</h1><p>{store.about}</p><Link className="btn" href="/shop">مشاهدهٔ زیورآلات <ArrowLeft size={16} /></Link></div>
      <img src={galleryHeroImage(store.hero_image)} alt={galleryHeroImage(store.hero_image) === store.hero_image ? store.home_hero_image_alt || '' : galleryHeroAlt} />
    </header>
    {content.sections.length > 0 && <div className="about-sections">{content.sections.map(renderSection)}</div>}
    <section className="about-bottom-cta"><div><h2>مدل‌های موجود را ببینید</h2></div><Link className="btn outline" href="/shop">مشاهده محصولات <ArrowLeft size={16} /></Link></section>
  </main>;
}
