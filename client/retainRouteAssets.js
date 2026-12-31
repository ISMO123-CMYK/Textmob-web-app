import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Firebase replaces the entire Hosting release. Keep recent module graphs for
// tabs still running old entry points, without retaining obsolete HTML or maps.
export function retainRouteAssets() {
  const hashed = /^[\w.-]+-[\w-]{8}\.(?:js|css)$/
  let directory, manifest, previous, files
  return {
    name: 'retain-route-assets',
    apply: 'build',
    configResolved(config) {
      directory = join(config.root, config.build.outDir, 'assets')
      manifest = join(directory, '..', '.route-releases.json')
    },
    buildStart() {
      const names = existsSync(directory) ? readdirSync(directory).filter(name => hashed.test(name)) : []
      previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : [names]
      files = new Map(names.map(name => [name, readFileSync(join(directory, name))]))
    },
    writeBundle() {
      const current = readdirSync(directory).filter(name => hashed.test(name)).sort()
      const releases = [current]
      for (const release of previous) {
        if (!release.length || !release.every(name => files.has(name))) continue
        if (releases.some(list => list.join() === release.join())) continue
        releases.push(release)
        if (releases.length === 4) break
      }
      const written = new Set(current)
      for (const name of releases.slice(1).flat()) {
        if (written.has(name)) continue
        writeFileSync(join(directory, name), files.get(name))
        written.add(name)
      }
      writeFileSync(manifest, JSON.stringify(releases))
    },
  }
}
