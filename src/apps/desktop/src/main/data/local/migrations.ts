import init0000 from '../../../../drizzle/0000_smiling_zuras.sql?raw'
import candidateMatching0001 from '../../../../drizzle/0001_candidate_matching.sql?raw'
import pop3MailConfig0002 from '../../../../drizzle/0002_pop3_mail_config.sql?raw'
import resumeDocuments0003 from '../../../../drizzle/0003_resume_documents.sql?raw'
import resumeAnalyses0004 from '../../../../drizzle/0004_resume_analyses.sql?raw'
import v2exIngest0005 from '../../../../drizzle/0005_v2ex_ingest.sql?raw'
import jobAnalyses0006 from '../../../../drizzle/0006_job_analyses.sql?raw'
import sourceThrottle0007 from '../../../../drizzle/0007_source_throttle.sql?raw'
import jobKeywords0008 from '../../../../drizzle/0008_job_keywords.sql?raw'
import jobScoreTitle0009 from '../../../../drizzle/0009_job_score_title.sql?raw'

/**
 * 迁移清单。
 *
 * 迁移 SQL 由 `pnpm --filter @jobpilot/desktop db:generate`（drizzle-kit）生成，
 * 再用 ?raw 内联进主进程包：这样打包后不需要额外拷贝 migrations 目录，
 * 也不用约定 asar 之外的资源路径。新增迁移时在末尾追加一项，顺序即执行顺序。
 */
export const migrations: { id: string; sql: string }[] = [
  { id: '0000_smiling_zuras', sql: init0000 },
  { id: '0001_candidate_matching', sql: candidateMatching0001 },
  { id: '0002_pop3_mail_config', sql: pop3MailConfig0002 },
  { id: '0003_resume_documents', sql: resumeDocuments0003 },
  { id: '0004_resume_analyses', sql: resumeAnalyses0004 },
  { id: '0005_v2ex_ingest', sql: v2exIngest0005 },
  { id: '0006_job_analyses', sql: jobAnalyses0006 },
  { id: '0007_source_throttle', sql: sourceThrottle0007 },
  { id: '0008_job_keywords', sql: jobKeywords0008 },
  { id: '0009_job_score_title', sql: jobScoreTitle0009 }
]
