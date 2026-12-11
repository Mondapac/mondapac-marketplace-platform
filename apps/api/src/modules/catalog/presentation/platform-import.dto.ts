import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IMPORT_JOB_STATES,
  START_AS,
  STOP_REASONS,
} from '../domain/platform-import/platform-import-job';

// The requests and answers of the admin platform import (catalog design 14a).

export class PlatformImportCheckRequest {
  @ApiProperty({
    description:
      'The file name as the browser sent it. It is only a label: it is cleaned to letters, digits and ' +
      '. _ ( ) - and spaces, never echoed as sent and never part of a path. The type of the file is ' +
      'read from its content, not from the name.',
  })
  fileName?: string;

  @ApiProperty({
    description:
      'The file as standard base64 text: a CSV file (UTF-8, comma-separated, a header row) or an XLSX ' +
      'workbook (first worksheet, header in the first non-empty row, no formulas, no macros), at ' +
      'most 10 MiB (50 MiB unpacked for an XLSX) and 5,000 rows, at most 10,000 characters a cell.',
  })
  data!: string;
}

export class PlatformImportStartRequest {
  @ApiProperty({ enum: START_AS, description: 'The status new products start in.' })
  startAs!: string;

  @ApiProperty({
    description:
      'true leaves out the rows with errors. A file with errors is confirmed only with true.',
  })
  skipErrors!: boolean;
}

export class ImportColumnDto {
  @ApiProperty() key!: string;
  @ApiProperty() header!: string;
  @ApiProperty() required!: boolean;
}

export class PlatformImportTemplateDto {
  @ApiProperty({ type: [ImportColumnDto] }) columns!: ImportColumnDto[];
  @ApiProperty({ type: [String] }) typesOffered!: string[];
  @ApiProperty({ type: Object }) limits!: { rows: number; fileBytes: number };
  @ApiProperty({
    type: [String],
    description: 'The `attr[<code>]` columns added for the feature set asked for.',
  })
  attributeColumns!: string[];
  @ApiProperty() filename!: string;
  @ApiProperty({ description: 'The template file as CSV text.' }) csv!: string;
  @ApiProperty() xlsxFilename!: string;
  @ApiProperty({ description: 'The same template as an XLSX file, standard base64.' })
  xlsx!: string;
}

export class ImportErrorLineDto {
  @ApiProperty() rowNumber!: number;
  @ApiProperty() column!: string;
  @ApiProperty() code!: string;
  @ApiProperty() value!: string;
  @ApiProperty({ nullable: true, type: Number }) otherRow!: number | null;
}

export class ImportFailureLineDto {
  @ApiProperty() rowNumber!: number;
  @ApiProperty() title!: string;
  @ApiProperty() code!: string;
}

export class ImportPreviewRowDto {
  @ApiProperty() rowNumber!: number;
  @ApiProperty() title!: string;
  @ApiProperty() category!: string;
  @ApiProperty() typeCode!: string;
  @ApiProperty() brand!: string;
}

export class IgnoredColumnDto {
  @ApiProperty() header!: string;
  @ApiProperty() certification!: boolean;
}

export class PlatformImportDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: IMPORT_JOB_STATES }) state!: string;
  @ApiProperty() fileLabel!: string;
  @ApiProperty() fileBytes!: number;
  @ApiProperty({ enum: ['csv', 'xlsx'] }) format!: string;
  @ApiProperty() rows!: number;
  @ApiProperty() ready!: number;
  @ApiProperty() errors!: number;
  @ApiProperty() warnings!: number;
  @ApiProperty({ type: [IgnoredColumnDto] }) ignoredColumns!: IgnoredColumnDto[];
  @ApiProperty({ enum: START_AS, nullable: true, type: String }) startAs!: string | null;
  @ApiProperty({ nullable: true, type: Boolean }) skipErrors!: boolean | null;
  @ApiProperty({ nullable: true, type: Number }) toImport!: number | null;
  @ApiProperty() added!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ enum: STOP_REASONS, nullable: true, type: String }) stopReason!: string | null;
  @ApiProperty() canResume!: boolean;
  @ApiProperty() checkedAt!: string;
  @ApiProperty({ nullable: true, type: String }) startedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) finishedAt!: string | null;
  @ApiProperty({ nullable: true, type: Number }) durationSeconds!: number | null;
  @ApiProperty({ type: [ImportErrorLineDto], description: 'At most 100; the report has all.' })
  errorLines!: ImportErrorLineDto[];
  @ApiProperty({ type: [ImportFailureLineDto], description: 'At most 100; the report has all.' })
  failureLines!: ImportFailureLineDto[];
  @ApiProperty({ type: [ImportPreviewRowDto], description: 'The first five ready rows.' })
  preview!: ImportPreviewRowDto[];
}

export class PlatformImportCurrentDto {
  @ApiPropertyOptional({ type: PlatformImportDto, nullable: true })
  import!: PlatformImportDto | null;
}

export class PlatformImportDiscardedDto {
  @ApiProperty() discarded!: boolean;
}

export class PlatformImportPhotoRequest {
  @ApiProperty({
    description:
      "The picture's file name as the page read it (a name inside a ZIP counts by its last part). " +
      'It is cleaned like the names in the file and matched without case.',
  })
  name!: string;

  @ApiProperty({
    description:
      'The picture as standard base64 text: JPEG, PNG or WebP by content, at most 4 MiB, at least ' +
      '500 px on its longest side.',
  })
  data!: string;
}

export class PlatformImportPhotoDto {
  @ApiProperty({ description: 'The name as kept: cleaned, lower case.' }) name!: string;
}

export class PlatformImportPhotoNameDto {
  @ApiProperty({ description: 'A name a ready row lists, cleaned, lower case.' }) name!: string;
  @ApiProperty() staged!: boolean;
}

export class PlatformImportPhotosDto {
  @ApiProperty({ type: [PlatformImportPhotoNameDto] }) names!: PlatformImportPhotoNameDto[];
  @ApiProperty() stagedCount!: number;
  @ApiProperty() stagedBytes!: number;
  @ApiProperty() maxPhotos!: number;
  @ApiProperty() maxBytes!: number;
  @ApiProperty({ description: 'true while the file is only checked: pictures may be added.' })
  open!: boolean;
}
