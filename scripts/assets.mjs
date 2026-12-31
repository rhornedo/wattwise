import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const revise = (document, assets) => {
  const path = 'docs/' + document
  let text = readFileSync(path, 'utf8')
  for (const asset of assets) {
    const hash = createHash('sha256')
      .update(readFileSync('docs/' + asset))
      .digest('hex')
      .slice(0, 12)
    const name = asset.replaceAll('.', String.raw`\.`)
    const pattern = new RegExp(name + '(?:[?]v=[a-f0-9]+)?', 'g')
    if (!pattern.test(text)) throw new Error('Missing link to ' + asset)
    text = text.replace(pattern, asset + '?v=' + hash)
  }
  writeFileSync(path, text)
}
revise('planner.css', ['shore.svg'])
revise('index.html', ['planner.css', 'areas.js', 'planner.js', 'mark.svg'])
