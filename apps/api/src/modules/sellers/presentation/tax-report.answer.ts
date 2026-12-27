import type { HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccessDenied } from '../../../platform/authz';
import type { TaxReportFailure } from '../application/use-cases/own-tax-report-create.use-case';
import { errorOf, fail, type MyFileError } from './my-file.answer';

/** The codes of a seller's own report (tax section PR 4.1); every other one is the module's own answer. */
const STATUS: Readonly<Record<string, number>> = {
  'tax-report.not-open': 409,
  'tax-report.open-exists': 409,
  'tax-report.too-many': 429,
  'tax.registration-unchanged': 409,
};

export function taxReportRefusal(
  error: TaxReportFailure | AccessDenied,
  response: Response,
): HttpException {
  const status = STATUS[error.code];
  return status === undefined ? errorOf(error as MyFileError, response) : fail(status, error.code);
}

export function requireJson(request: Request): void {
  if (request.is('application/json') !== 'application/json') {
    throw fail(415, 'request.body-unsupported');
  }
}
