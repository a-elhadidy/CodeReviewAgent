// Must stay the first import: the logger reads LOG_LEVEL as soon as it is imported
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CodeReviewOrchestrator } from './orchestrator.js';
import type { ReviewReport } from './types/report-types.js';
import { ErrorCodes, ReportGenerator, formatError, isReviewError } from './utils/index.js';
import { parseArguments, validateEnvironment } from './utils/validation.js';

const REPORTS_DIR = resolve('reports');

/** What the user can do about an error */
const HINTS: Record<string, string> = {
  [ErrorCodes.PR_NOT_FOUND]:
    'Check the owner, repo and PR number. A private repository needs a GITHUB_TOKEN with access to it.',
  [ErrorCodes.GITHUB_API_ERROR]:
    'Check that GITHUB_TOKEN in your .env file is valid, and that you have not hit the GitHub rate limit.',
  [ErrorCodes.AGENT_TIMEOUT]: 'The PR may be too large, or the API slow. Try again later.',
  [ErrorCodes.AGENT_FAILED]:
    'Check your API credentials, ANTHROPIC_MODEL and network connection. Details are in logs/error.log.',
  [ErrorCodes.STRUCTURED_OUTPUT_FAILED]: 'This is usually temporary. Run the review again.',
  [ErrorCodes.VALIDATION_FAILED]: 'This is usually temporary. Run the review again.'
};

/** Save the report as JSON, Markdown and HTML, and return the file paths */
async function saveReports(report: ReviewReport): Promise<string[]> {
  const generator = new ReportGenerator();
  const { owner, repo, number } = report.pullRequest;
  const contents = {
    json: generator.generateJSONReport(report),
    md: generator.generateMarkdownReport(report),
    html: generator.generateHTMLReport(report)
  };

  await mkdir(REPORTS_DIR, { recursive: true });
  return Promise.all(
    Object.entries(contents).map(async ([extension, content]) => {
      const path = join(REPORTS_DIR, `${owner}_${repo}_${number}.${extension}`);
      await writeFile(path, content, 'utf8');
      return path;
    })
  );
}

/**
 * Main entry point for the Claude Multi-Agent Code Review System
 * Usage: npm run dev -- <owner> <repo> <pr-number>
 */
async function main(): Promise<void> {
  const { owner, repo, prNumber } = parseArguments(process.argv.slice(2));

  if (validateEnvironment(process.env) === 'bedrock') {
    // The SDK ignores the AWS credentials without this switch
    process.env.CLAUDE_CODE_USE_BEDROCK = '1';
    console.log('🔐 Using AWS Bedrock authentication');
  } else {
    console.log('🔐 Using Anthropic API authentication');
  }
  if (!process.env.GITHUB_TOKEN) {
    console.warn('⚠️  GITHUB_TOKEN is not set. Only public repositories work, with a low rate limit.');
  }

  console.log(`🔍 Reviewing ${owner}/${repo} #${prNumber}. This usually takes a few minutes.`);
  const report = await new CodeReviewOrchestrator().reviewPullRequest(owner, repo, prNumber);
  const paths = await saveReports(report);

  const { summary } = report;
  console.log(`\n✅ Review complete: ${summary.overallScore}/100`);
  console.log(
    `   ${summary.totalFiles} file(s), ${summary.criticalIssues} critical issue(s), ` +
    `${summary.highPriorityTests} high-priority test gap(s), ${summary.refactoringOpportunities} refactoring(s)`
  );
  if (summary.totalFiles === 0) console.log('   This PR changes no code files, so there was nothing to review.');
  console.log(`\n📄 Reports saved:\n${paths.map(path => `   ${path}`).join('\n')}`);
}

main().catch((error: unknown) => {
  console.error(`\n❌ ${formatError(error)}`);
  const hint = isReviewError(error) ? HINTS[error.code] : undefined;
  if (hint) console.error(`   ${hint}`);
  // Not process.exit(), which could cut off log files that are still being written
  process.exitCode = 1;
});
