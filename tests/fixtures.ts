import type { ReviewReport } from '../src/types/index.js';

/** A complete report. Returns a new object each time, so tests can change it. */
export const createReport = (): ReviewReport => ({
  pullRequest: { owner: 'octocat', repo: 'hello', number: 1 },
  fileReviews: [
    {
      file: 'src/a.ts',
      codeQuality: {
        file: 'src/a.ts',
        issues: [
          { line: 12, severity: 'critical', category: 'security', description: 'SQL injection', suggestion: 'Use placeholders' }
        ],
        overallScore: 75,
        summary: 'One critical issue.'
      },
      testCoverage: {
        file: 'src/a.ts',
        hasTests: true,
        testFiles: ['src/a.test.ts'],
        untestedPaths: [
          { type: 'branch', location: 'find (line 14)', priority: 'high', reasoning: 'Error path', suggestedTest: "it('fails', () => {})" }
        ],
        coverageEstimate: 60,
        summary: 'Partly covered.'
      },
      refactorings: {
        file: 'src/a.ts',
        suggestions: [
          { type: 'modernize', location: 'find (line 14)', impact: 'low', description: 'Use ??', before: 'a || b', after: 'a ?? b', benefits: 'Keeps 0' }
        ],
        summary: 'Small cleanups.'
      }
    }
  ],
  summary: { totalFiles: 1, overallScore: 71, criticalIssues: 1, highPriorityTests: 1, refactoringOpportunities: 1 },
  recommendations: [
    { priority: 'critical', category: 'Security', description: 'Fix the injection', files: ['src/a.ts'] }
  ],
  metadata: { analyzedAt: '2026-01-01T00:00:00.000Z', duration: 1000, agentVersions: { orchestrator: '1.0.0' } }
});
