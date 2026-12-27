import 'dotenv/config';
import { describe, expect, it } from 'vitest';
import { CodeReviewOrchestrator } from '../src/orchestrator.js';
import { ANALYSIS_UNAVAILABLE } from '../src/prompts/index.js';
import { ReviewReportSchema } from '../src/types/index.js';

/**
 * Reviews a real PR, which needs the credentials in .env and costs money.
 * Skipped by "npm test". Run it with: npm run test:integration
 */
describe.runIf(import.meta.env.MODE === 'integration')('Integration', () => {
  it('should review a real small PR', { timeout: 10 * 60_000 }, async () => {
    const report = await new CodeReviewOrchestrator({ maxRetries: 1 })
      .reviewPullRequest('udacity', 'cd14715-simple-todo-app', 1);

    expect(ReviewReportSchema.safeParse(report).success).toBe(true);
    expect(report.fileReviews.map(review => review.file)).toEqual(['fixtures/clean-code.ts']);

    const { codeQuality, testCoverage, refactorings } = report.fileReviews[0]!;
    for (const analysis of [codeQuality, testCoverage, refactorings]) {
      expect(analysis.summary).not.toContain(ANALYSIS_UNAVAILABLE);
    }
    // This file has no tests, so the analyzer must find gaps
    expect(testCoverage.untestedPaths.length).toBeGreaterThan(0);
    expect(report.recommendations.length).toBeGreaterThan(0);
  });
});
