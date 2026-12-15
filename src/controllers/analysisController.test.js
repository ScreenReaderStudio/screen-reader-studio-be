import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

const previousSupabaseUrl = process.env.SUPABASE_URL;
const previousSupabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
const { saveAnalysisResult } = await import('./analysisController.js');

if (previousSupabaseUrl === undefined) {
  delete process.env.SUPABASE_URL;
} else {
  process.env.SUPABASE_URL = previousSupabaseUrl;
}

if (previousSupabaseServiceKey === undefined) {
  delete process.env.SUPABASE_SERVICE_KEY;
} else {
  process.env.SUPABASE_SERVICE_KEY = previousSupabaseServiceKey;
}

function createResponse() {
  const response = new EventEmitter();
  response.headersSent = false;
  response.writableEnded = false;
  response.status = (status) => {
    response.statusCode = status;

    return response;
  };
  response.json = (body) => {
    response.body = body;
    response.headersSent = true;
    response.writableEnded = true;

    return response;
  };

  return response;
}

describe('saveAnalysisResult', () => {
  const validAccessToken = 'a'.repeat(43);

  function createSaveRequest({ body, accessToken = validAccessToken }) {
    return {
      body,
      userId: 'user-1',
      get(name) {
        return name.toLowerCase() === 'x-analysis-job-token' ? accessToken : undefined;
      },
    };
  }

  it('jobId 없이 결과 본문만 보내면 저장하지 않고 400으로 거부한다', async () => {
    const request = createSaveRequest({
      body: {
        pageContent: '<main>변조된 결과</main>',
        accessibilityAnalysis: { violations: [] },
        screenReaderScript: [{ text: '버튼, 확인', selector: 'button' }],
        selectedScreenReader: 'voiceover',
      },
    });
    const response = createResponse();

    await saveAnalysisResult(request, response);

    assert.equal(response.statusCode, 400);
    assert.equal(response.body.code, 'INVALID_REQUEST');
  });

  it('형식이 잘못된 jobId나 작업 토큰은 조회 전에 404로 응답한다', async () => {
    const cases = [
      { jobId: 'not-a-uuid', accessToken: validAccessToken },
      { jobId: '2f1c6d4e-8b7a-4c3d-9e2f-1a2b3c4d5e6f', accessToken: '' },
    ];

    for (const { jobId, accessToken } of cases) {
      const response = createResponse();

      await saveAnalysisResult(createSaveRequest({ body: { jobId }, accessToken }), response);

      assert.equal(response.statusCode, 404);
      assert.equal(response.body.code, 'JOB_NOT_FOUND');
    }
  });
});
