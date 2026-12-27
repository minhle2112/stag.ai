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
  'firstOnly': { one: 'First {count} result', other: 'First {count} results' },
  'split': 'Split to view 2 files',
  'unsplit': 'Back to one file',
  'closeHalf': 'Close this half',
  'pickHalf': 'Pick a file in the tree',
  'view': 'View',
  'edit': 'Edit',
  'notEditable': "This file can't be edited in the app",
  'tooBig': 'This file is too large to edit in the app',
  'emptyFile': 'Empty file'
}

export default en
