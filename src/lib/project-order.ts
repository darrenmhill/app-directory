/** Numbered projects first, 1 at the front. 0 is a project nobody has placed: after those. */
export function inOrder<T extends { displayOrder: number; stars: number; githubName: string }>(projects: T[]): T[] {
  return projects.toSorted((a, b) => (a.displayOrder || Infinity) - (b.displayOrder || Infinity) || b.stars - a.stars || a.githubName.localeCompare(b.githubName));
}
