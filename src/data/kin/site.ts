// Karate India Network: navigation and footer (owner's specification of
// 3 December 2026, "Primary navigation": Home, Course, Affiliation, Events,
// We, Search, with mega menus). Every link is a public KIN path; the
// middleware serves it from src/pages/kin/** (src/lib/kin.ts).

export interface KinNavLink { label: string; href: string; note?: string }
export interface KinNavItem { label: string; href: string; links?: KinNavLink[] }

export const KIN_NAV: KinNavItem[] = [
  { label: 'Home', href: '/' },
  {
    label: 'Course', href: '/course',
    links: [
      { label: 'Individual', href: '/course/individual', note: 'Learning Karate, from foundation to advanced' },
      { label: 'Performance', href: '/course/performance', note: 'Competitive athlete development' },
      { label: 'Professional', href: '/course/professional', note: 'Instructors, coaches and officials' },
      { label: 'Educational', href: '/course/educational', note: 'Schools, colleges and universities' },
      { label: 'Corporate', href: '/course/corporate', note: 'Programmes for organisations' },
      { label: 'Institutional', href: '/course/institutional', note: 'Academies, communities and regions' },
      { label: 'Launch & Growth', href: '/launch-and-growth', note: 'Establish and grow an academy' },
      { label: 'All programmes', href: '/course' },
    ],
  },
  // Owner, 6 December 2026: fees "visibility highest". One press from every page.
  { label: 'Fees', href: '/fees' },
  {
    label: 'Affiliation', href: '/affiliation',
    links: [
      { label: 'Individual', href: '/affiliation/individual' },
      { label: 'Instructor', href: '/affiliation/instructor' },
      { label: 'Academy', href: '/affiliation/academy' },
      { label: 'Club & Dojo', href: '/affiliation/club' },
      { label: 'District', href: '/affiliation/district' },
      { label: 'State', href: '/affiliation/state' },
      { label: 'School', href: '/affiliation/school' },
      { label: 'College & University', href: '/affiliation/college' },
      { label: 'Institutional', href: '/affiliation/institutional' },
      { label: 'Corporate', href: '/affiliation/corporate' },
    ],
  },
  {
    label: 'Events', href: '/events',
    links: [
      { label: 'Championships', href: '/events?type=championships' },
      { label: 'Leagues', href: '/events?type=leagues' },
      { label: 'Camps', href: '/events?type=camps' },
      { label: 'Seminars', href: '/events?type=seminars' },
      { label: 'Workshops', href: '/events?type=workshops' },
      { label: 'Corporate events', href: '/events?type=corporate' },
      { label: 'Upcoming events', href: '/events' },
      { label: 'Results', href: '/events/results' },
    ],
  },
  {
    label: 'We', href: '/we',
    links: [
      { label: 'Who we are', href: '/we' },
      { label: 'Our work', href: '/we/our-work' },
      { label: 'Corporate', href: '/corporate' },
      { label: 'Institutional development', href: '/launch-and-growth' },
      { label: 'Partnerships', href: '/partnerships' },
      { label: 'Research', href: '/knowledge' },
      { label: 'Opportunities', href: '/opportunities' },
      { label: 'Governance', href: '/we/governance' },
      { label: 'Contact', href: '/we/contact' },
    ],
  },
];

export const KIN_FOOTER: Array<{ heading: string; links: KinNavLink[] }> = [
  {
    heading: 'Learn',
    links: [
      { label: 'All programmes', href: '/course' },
      { label: 'Fees', href: '/fees' },
      { label: 'Education', href: '/education' },
      { label: 'Knowledge', href: '/knowledge' },
    ],
  },
  {
    heading: 'Connect',
    links: [
      { label: 'Affiliation', href: '/affiliation' },
      { label: 'Network', href: '/network' },
      { label: 'Partnerships', href: '/partnerships' },
    ],
  },
  {
    heading: 'Develop',
    links: [
      { label: 'Corporate', href: '/corporate' },
      { label: 'Launch & Growth', href: '/launch-and-growth' },
      { label: 'Opportunities', href: '/opportunities' },
    ],
  },
  {
    heading: 'Institution',
    links: [
      { label: 'Who we are', href: '/we' },
      { label: 'Events', href: '/events' },
      { label: 'Contact', href: '/we/contact' },
    ],
  },
];
