// The seam of the file import and the reading of an uploaded file are shared rules now (the
// translation import uses them too); this module keeps the catalog's names for them.
export {
  csvParser,
  IMPORT_FORMATS,
  IMPORT_PARSERS,
  isZipContainer,
  looksLikeText,
  readImportFile,
  type FileRefusal,
  type ImportFileParser,
  type ImportFormat,
  type ParsedRow,
  type ParsedTable,
} from '@mondapac/platform-import';
