import { saveAnalysis, getAnalysisById } from '../services/analysisService.js';
import { getJob } from '../services/analysisJobs/repository.js';
import { SECRET_PATTERN, UUID_PATTERN } from './analysisJobController.js';

export const saveAnalysisResult = async (req, res) => {
  try {
    const userId = req.userId;
    const jobId = req.body?.jobId;
    const accessToken = req.get('X-Analysis-Job-Token') ?? '';

    if (!userId) {
      return res.status(401).json({ message: '인증되지 않은 사용자입니다.' });
    }

    // 공유 데이터는 서버가 완료한 작업 결과로만 만든다. 클라이언트가 보낸 결과는 받지 않는다.
    if (typeof jobId !== 'string' || jobId.length === 0) {
      return res.status(400).json({
        code: 'INVALID_REQUEST',
        message: '공유할 분석 작업 ID가 필요합니다.',
      });
    }

    const job =
      UUID_PATTERN.test(jobId) && SECRET_PATTERN.test(accessToken)
        ? await getJob(jobId, accessToken)
        : null;

    if (!job) {
      return res
        .status(404)
        .json({ code: 'JOB_NOT_FOUND', message: '분석 작업을 찾을 수 없습니다.' });
    }

    if (job.status !== 'succeeded' || !job.result) {
      return res
        .status(409)
        .json({ code: 'JOB_NOT_READY', message: '분석 결과가 아직 준비되지 않았습니다.' });
    }

    const { pageContent, accessibilityAnalysis, screenReaderScript } = job.result;
    const analysisId = await saveAnalysis({
      userId,
      pageContent,
      accessibilityAnalysis,
      screenReaderScript,
      selectedScreenReader: job.result.selectedScreenReader ?? job.screen_reader,
      sourceJobId: jobId,
    });

    res.status(201).json({ id: analysisId, message: '분석 결과가 성공적으로 저장되었습니다.' });
  } catch (error) {
    console.error('분석 결과 저장 중 에러 발생:', error);
    res.status(500).json({ message: error.message || '서버 내부 오류가 발생했습니다.' });
  }
};

export const getAnalysisResult = async (req, res) => {
  try {
    const { id } = req.params;
    const analysis = await getAnalysisById(id);

    if (!analysis) {
      return res.status(404).json({ message: '분석 결과를 찾을 수 없습니다.' });
    }

    res.status(200).json(analysis);
  } catch (error) {
    console.error('분석 결과 조회 중 에러 발생:', error);
    res.status(500).json({ message: error.message || '서버 내부 오류가 발생했습니다.' });
  }
};
