import { buildIdempotencyKey } from '@openprim/util';

export const request = {
  idempotency_key: buildIdempotencyKey('charge', 'order', orderId),
};
