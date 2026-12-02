import { errorResponse } from '../lib/api-v1/http';
import { ApiError } from '../lib/api-v1/errors';
(async () => {
  const hdrs = (r: Response) => Object.fromEntries([...r.headers.entries()].filter(([k]) => /www-auth|retry/i.test(k)));
  const r = errorResponse(new ApiError('UNAUTHORIZED', 'Invalid or missing API key'));
  console.log(401, r.status, JSON.stringify(hdrs(r)), await r.text(), r.headers.get('content-type'));
  const r2 = errorResponse(new ApiError('RATE_LIMITED', 'Too many', { reason: 'WINDOW', retryAfterSec: 7 }));
  console.log(429, r2.status, JSON.stringify(hdrs(r2)), await r2.text());
  const r2b = errorResponse(new ApiError('RATE_LIMITED', 'Too many', { reason: 'SERVER_BUSY' }));
  console.log('429-noRetryAfterSec', r2b.status, JSON.stringify(hdrs(r2b)));
  const orig = console.error; const logged: string[] = [];
  console.error = (...a: any[]) => logged.push(a.join(' '));
  const r3 = errorResponse(new Error('db password=hunter2 okb_SECRETKEY'));
  console.error = orig;
  console.log(500, r3.status, JSON.stringify(hdrs(r3)), await r3.text());
  console.log('logged:', JSON.stringify(logged));
  const r4 = errorResponse('string thrown'); console.log('nonError', r4.status);
  const r5 = errorResponse(null); console.log('null', r5.status);
})();
