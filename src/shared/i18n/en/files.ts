import type { EnNamespace } from '../types'
import type vi from '../vi/files'

const en: EnNamespace<typeof vi> = {
  'empty': 'Open files appear here',
  'filter': 'Filter, or ? to search',
  'clear': 'Clear',
  'collapse': 'Collapse folders',
  'showTree': 'Show file tree',
  'hideTree': 'Hide file tree',
  'resize': 'Resize',
  'more': 'More',
  'openDefault': 'Open with default app',
  'reveal': 'Show in Explorer',
  'copyPath': 'Copy path',
  'source': 'Source',
  'preview': 'Preview',
  'deleted': 'File was deleted',
  'binary': 'Binary file',
  'cut': 'Showing the beginning only',
  'cutLine': 'Line {line} is past the part shown',
  'noMatch': 'No results',
  'noFiles': 'Empty folder',
  'readFailed': "Couldn't read",
  'openFailed': "Couldn't open",
  'firstOnly': { one: 'First {count} result', other: 'First {count} results' }
}

export default en
