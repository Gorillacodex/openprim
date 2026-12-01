/** One robots.txt group for named crawlers, rendered after the `User-agent: *` group. */
export interface RobotsGroup {
  /** RFC 9309 crawler identifiers, for example `['GPTBot', 'ClaudeBot']`. Configure the wildcard group with the top-level options. */
  userAgents: string[]
  allow?: string[]
  disallow?: string[]
}

export interface BuildRobotsTxtInput {
  sitemapUrl: string
  disallowPaths?: string[]
  allowAll?: boolean
  /** Per-agent groups, written after the `*` group in the given order, each after a blank line. */
  groups?: RobotsGroup[]
  /** Comment lines written first, each as `# text`. */
  comments?: string[]
}

/** Every value becomes one line; a line break in it could add directives, so it is refused. */
function line(value: string, field: string): string {
  if (/[\r\n]/.test(value)) throw new RangeError(`buildRobotsTxt: ${field} must not contain a line break`)
  return value
}

function groupPath(value: string, field: string): string {
  const path = line(value, field).trim()
  if (path !== '' && (!path.startsWith('/') || path.includes('#'))) {
    throw new RangeError(`buildRobotsTxt: ${field} must be empty or a URI path pattern`)
  }
  return path
}

function groupLines(group: RobotsGroup): string[] {
  if (group.userAgents.length === 0) throw new RangeError('buildRobotsTxt: a group needs at least one user agent')
  const allow = group.allow ?? []
  const disallow = group.disallow ?? []
  // A group with no rules would merge into the next group's user agents.
  if (allow.length + disallow.length === 0) {
    throw new RangeError('buildRobotsTxt: a group needs at least one allow or disallow path')
  }
  return [
    ...group.userAgents.map((agent) => {
      const token = line(agent, 'userAgents').trim()
      if (token === '*') throw new RangeError('buildRobotsTxt: use the top-level options for the * group')
      if (!/^[A-Za-z_-]+$/.test(token)) {
        throw new RangeError('buildRobotsTxt: userAgents must be RFC 9309 crawler identifiers')
      }
      return `User-agent: ${token}`
    }),
    ...allow.map((path) => `Allow: ${groupPath(path, 'allow')}`),
    ...disallow.map((path) => `Disallow: ${groupPath(path, 'disallow')}`),
  ]
}

export function buildRobotsTxt(input: BuildRobotsTxtInput): string {
  const lines: string[] = (input.comments ?? []).map((comment) => `# ${line(comment, 'comments')}`)
  if (input.allowAll !== false) {
    lines.push('User-agent: *', 'Allow: /')
  } else {
    lines.push('User-agent: *', 'Disallow: /')
  }
  for (const path of input.disallowPaths ?? []) {
    lines.push(`Disallow: ${line(path, 'disallowPaths')}`)
  }
  const groups = input.groups ?? []
  for (const group of groups) {
    lines.push('', ...groupLines(group))
  }
  if (groups.length > 0) lines.push('')
  lines.push(`Sitemap: ${line(input.sitemapUrl, 'sitemapUrl')}`)
  return `${lines.join('\n')}\n`
}
