import type { EnNamespace } from '../types'
import type vi from '../vi/preview'

const en: EnNamespace<typeof vi> = {
  opening: 'Opening…',
  notText: 'The file is not text.',
  'code.outline': 'OUTLINE · {count}',
  'code.lines': { one: '{count} line', other: '{count} lines' },
  'pv.missing': 'This file is no longer on disk.',
  'pv.image': 'IMAGE',
  'pv.pdfFailed': "Can't read the PDF file: {error}",
  'pv.wordFailed': "Can't read the Word file: {error}",
  'pv.sheetFailed': "Can't read the spreadsheet: {error}",
  'pv.pptxFailed': "Can't read the PowerPoint file: {error}",
  'pv.zipFailed': "Can't read the archive: {error}",
  'pv.fontFailed': "Can't read the font: {error}",
  'pv.zoomOut': 'Zoom out',
  'pv.fit': 'Fit',
  'pv.zoomIn': 'Zoom in',
  'pv.sheetCut': 'Only the first {n} rows are shown. Open it in an external app (button at the top) to see the whole file.',
  'pv.sheetEmpty': 'Empty sheet.',
  'pv.slides': {
    one: '{count} slide · approximate preview (charts, SmartArt and effects are not drawn)',
    other: '{count} slides · approximate preview (charts, SmartArt and effects are not drawn)'
  },
  'pv.hasScript': "This page has JavaScript — the preview here doesn't run scripts.",
  'pv.runInBrowser': 'Run in Browser',
  'pv.desktop': 'Desktop',
  'pv.phone': 'Phone',
  'pv.zipSummary': { one: '{count} file · {size} unpacked', other: '{count} files · {size} unpacked' },
  'pv.fontSample': 'Vietnamese:',
  'pv.noViewer': "The app can't preview this file type yet.",
  'pv.useOpen': 'Use the open-with-default-app button at the top.',
  'pptx.invalid': 'Not a valid PowerPoint (.pptx) file',
  'pptx.chart': 'Chart',
  'pptx.object': 'Object',
  'pptx.unsupported': '{label} (not drawn by the app — click “Open”)',
  'err.outside': 'The path is outside the project',
  'err.tooLarge': 'The file is too large to view in the app ({size} MB, max {max} MB). Click “Open”.'
}

export default en
