// POST /api/me/import — 로그인 전 브라우저 기록 묶음 하나를 계정으로 옮긴다.
// 본문: { ticket, batchId(UUID), epoch, profile?, startedAt?, progress[], quiz[] } — 64 KiB·진도 200개·퀴즈 200개까지(넘으면 413).
// ticket이 지금 세션과 다르면 409 account_mismatch(아무것도 쓰지 않음). 잠금 계약 뒤 같은 batchId 영수증이 있으면
// 저장된 결과를 그대로 200으로 돌려주고 다시 적용하지 않는다(첫 처리 결과 고정). epoch가 다르면 409 epoch_mismatch.
import { errorResponse, guardMutation, handler, json } from '../../../../lib/auth/http.ts';
import {
  EpochMismatch,
  applyImport,
  epochMismatchResponse,
  requireSession,
  ticketMismatch,
  withProgressLock,
} from '../../../../lib/learner-db.ts';
import { IMPORT_MAX_BYTES, checkImportBatch } from '../../../../lib/learner-validate.ts';
import { lessonCatalog, providerList } from '../../../../lib/lesson-catalog.ts';

export const dynamic = 'force-dynamic';

export const POST = handler('me.import', async (req) => {
  const guard = await guardMutation(req, { maxBytes: IMPORT_MAX_BYTES });
  if ('response' in guard) return guard.response;
  const auth = await requireSession(req);
  if ('response' in auth) return auth.response;
  const mismatch = ticketMismatch(guard.body, auth.session);
  if (mismatch) return mismatch;
  const batch = checkImportBatch(guard.body, lessonCatalog(), providerList(), Date.now());
  if (!batch.ok) return errorResponse(batch.tooMany ? 413 : 400, batch.error);
  const userId = auth.session.userId;
  const out = await withProgressLock(userId, batch.value.epoch, (client) => applyImport(client, userId, batch.value));
  if (out instanceof EpochMismatch) return epochMismatchResponse(out);
  return json(200, out);
});
