import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage } from '../../../platform/images/image-pipeline';
import type { MalwareScanner } from '../../../platform/malware/malware-scanner';
import type { TaxEvidenceType } from '../domain/tax-registration-change';
import {
  MAX_TAX_EVIDENCE_BYTES,
  type TaxEvidenceIntake,
  type TaxEvidenceRefusal,
} from '../application/ports/tax-evidence';

/** Wide enough to read a page photographed whole; never enlarged. */
const LONGEST_SIDE = 4000;

/**
 * {@link TaxEvidenceIntake}. The scan always runs and only a clean verdict passes: without a
 * configured scanner every file is refused. A PDF is known by its first bytes and kept as received
 * (it is only ever served as an attachment); a picture is decoded within the shared pipeline's
 * bounds and written again from its pixels, so nothing hidden in the upload stays.
 */
export class ScanningTaxEvidenceIntake implements TaxEvidenceIntake {
  constructor(private readonly scanner: MalwareScanner) {}

  async inspect(
    bytes: Buffer,
  ): Promise<
    Result<{ readonly mediaType: TaxEvidenceType; readonly bytes: Buffer }, TaxEvidenceRefusal>
  > {
    if (bytes.length === 0) return err({ code: 'file.unreadable' });
    if (bytes.length > MAX_TAX_EVIDENCE_BYTES) return err({ code: 'file.too-large' });
    const verdict = await this.scanner.scan(bytes);
    if (verdict.status === 'infected') return err({ code: 'file.infected' });
    if (verdict.status !== 'clean') return err({ code: 'file.scan-unavailable' });
    if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') {
      // The scanner cannot look inside an encrypted file, and nobody could open it later. The entry is
      // in the trailer or its stream's dictionary, which are never compressed.
      // A name may be written with #xx escapes.
      const text = bytes
        .toString('latin1')
        .replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      if (/\/Encrypt(?![A-Za-z])/.test(text)) {
        return err({ code: 'file.password-protected' });
      }
      return ok({ mediaType: 'application/pdf', bytes });
    }
    const picture = await processImage(bytes, {
      maxUploadBytes: MAX_TAX_EVIDENCE_BYTES,
      jpegQuality: 90,
      renditions: [{ name: 'page', width: LONGEST_SIDE, height: LONGEST_SIDE, fit: 'inside' }],
    });
    if (!picture.ok) {
      const { code } = picture.error;
      return err({ code: code === 'file.too-small' ? 'file.unreadable' : code });
    }
    return ok({ mediaType: 'image/jpeg', bytes: picture.value[0]!.bytes });
  }
}
