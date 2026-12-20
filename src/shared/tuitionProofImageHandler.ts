import type { Response } from 'express';
import { canReadTuitionProofImage, decodeTuitionProofImageDataUrl } from './tuitionProofImage.ts';

export interface TuitionProofImageRecord {
  id: string;
  status: unknown;
  image_data_url: unknown;
}

export interface TuitionProofImageRequest {
  proofId: string;
  role: unknown;
}

export type FindTuitionProofImage = (proofId: string) => TuitionProofImageRecord | undefined;

/**
 * HTTP response handler for the protected proof-image endpoint.
 * Authentication is deliberately mounted by the server before this handler.
 */
export function handleTuitionProofImageRequest(
  input: TuitionProofImageRequest,
  findProofById: FindTuitionProofImage,
  res: Pick<Response, 'status' | 'json' | 'set' | 'send'>
): void {
  const proof = findProofById(input.proofId);
  // Keep unknown, non-pending and unauthorized responses indistinguishable.
  if (!proof || !canReadTuitionProofImage(input.role, proof.status)) {
    res.status(404).json({ error: 'Payment proof image not found' });
    return;
  }

  const image = decodeTuitionProofImageDataUrl(proof.image_data_url);
  if (!image) {
    res.status(404).json({ error: 'Payment proof image not found' });
    return;
  }

  res.set({
    'Content-Type': image.contentType,
    'Content-Length': String(image.bytes.length),
    'Cache-Control': 'private, no-store, max-age=0',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Vary': 'Origin, Authorization',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Referrer-Policy': 'no-referrer',
    'Content-Disposition': 'inline',
  });
  res.status(200).send(image.bytes);
}
