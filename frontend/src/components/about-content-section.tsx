import type { AboutSection } from '@/lib/types';

export function AboutContentSection({ section, muted = false, inFooter = false }: {
  section: AboutSection;
  muted?: boolean;
  inFooter?: boolean;
}) {
  const { config } = section;
  const prefix = inFooter ? 'footer-about' : 'about';
  const Heading = inFooter ? 'h3' : 'h2';
  const MemberHeading = inFooter ? 'h4' : 'h3';

  switch (section.type) {
    case 'text':
      return <section className={`${prefix}-copy-section${muted ? ' muted' : ''}`}>
        <div>{config.title && <Heading>{config.title}</Heading>}{config.body && <p>{config.body}</p>}</div>
      </section>;
    case 'image':
      if (!config.image_url) return null;
      return <figure className={`${prefix}-image-section`}>
        <img src={config.image_url} alt={config.caption || section.label} loading="lazy" />
        {config.caption && <figcaption>{config.caption}</figcaption>}
      </figure>;
    case 'statistics':
      return <section className={`${prefix}-stat-section`}>
        {config.title && <Heading>{config.title}</Heading>}
        <div className={`${prefix}-stat-grid`}>
          {(config.values || []).map((stat, index) => <div key={index}>
            <strong>{new Intl.NumberFormat('fa-IR').format(stat.value)}</strong>
            <span>{stat.label}</span>
          </div>)}
        </div>
      </section>;
    case 'team_members':
      return <section className={`${prefix}-team-section`}>
        {config.title && <Heading>{config.title}</Heading>}
        <div className={`${prefix}-team-grid`}>
          {config.members.map((member, index) => <article key={index}>
            <img src={member.image_url || '/placeholder.svg'} alt={member.name} loading="lazy" />
            <MemberHeading>{member.name}</MemberHeading>
            {member.role && <strong>{member.role}</strong>}
            {member.bio && <p>{member.bio}</p>}
          </article>)}
        </div>
      </section>;
    default:
      return null;
  }
}
