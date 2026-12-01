import { pinyin } from 'pinyin-pro'

const cache = new Map()

export function buildChampionIndex(list) {
  return (list || []).map((c) => {
    const name = c.champion_name || c.name
    if (!cache.has(name)) {
      let py = ''
      let ini = ''
      try {
        py = pinyin(name, { toneType: 'none', type: 'array' }).join('')
        ini = pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' }).join('')
      } catch (e) {
        py = ''
        ini = ''
      }
      const aliasPy = c.alias ? pinyin(c.alias, { toneType: 'none' }).replace(/\s/g, '') : ''
      cache.set(name, `${name} ${c.alias || ''} ${py} ${ini} ${aliasPy}`.toLowerCase())
    }
    return {
      value: name,
      label: name,
      alias: c.alias || '',
      search: cache.get(name)
    }
  })
}

export function championMatches(option, query) {
  if (!query) return true
  return option.search.includes(String(query).toLowerCase().trim())
}
