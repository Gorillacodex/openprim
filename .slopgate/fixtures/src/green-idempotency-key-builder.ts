import { buildIdempotencyKey } from '@platform-modules/util';

export const request = {
  idempotency_key: buildIdempotencyKey('charge', 'order', orderId),
};
