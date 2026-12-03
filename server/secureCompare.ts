import { createHash, timingSafeEqual } from 'node:crypto';

function hash(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function constantTimeEqual(left: string, right: string): boolean {
  return timingSafeEqual(hash(left), hash(right));
}
