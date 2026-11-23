// Which academy course leads to which, and is credited on upgrading.
//
// The owner, 23 November 2026: a learner who paid for "Taste the Discipline"
// "can also be upgraded", with that course's fee "subtracted" from Course 02.
// Course 02 runs from white belt to Shodan, so it contains Course 01's white-
// to-yellow span: what was paid for Course 01 is counted towards it, once.
// Add a line here for any other course that contains another.

export interface CourseUpgrade {
  from: string;
  to: string;
  why: string;
}

export const COURSE_UPGRADES: CourseUpgrade[] = [
  {
    from: 'course.shotokan.01-taste-the-discipline',
    to: 'course.shotokan.02-the-black-belt',
    why: 'Course 02 (white belt to Shodan) includes Course 01 (white to yellow belt); the Course 01 fee already paid is subtracted.',
  },
];
