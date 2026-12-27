import { beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { CodeReviewOrchestrator, type OrchestratorOptions } from '../src/orchestrator.js';
import { ANALYSIS_UNAVAILABLE } from '../src/prompts/index.js';

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query: vi.fn() }));
vi.mock('../src/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  logReviewStart: vi.fn(),
  logReviewComplete: vi.fn(),
  logReviewError: vi.fn()
}));

const mockQuery = vi.mocked(query);

/** Make query() yield these messages */
const respondWith = (...messages: unknown[]) =>
  mockQuery.mockImplementation((async function* () {
    yield* messages;
  }) as unknown as typeof query);

const success = (report: unknown) => ({
  type: 'result', subtype: 'success', is_error: false, structured_output: report, num_turns: 3, total_cost_usd: 0.1
});

const unavailable = `${ANALYSIS_UNAVAILABLE}: timed out`;

const fileReview = (file: string, overallScore: number, coverageEstimate: number) => ({
  file,
  codeQuality: {
    file,
    issues: [
      { line: 1, severity: 'critical', category: 'security', description: 'd', suggestion: 's' },
      { line: 2, severity: 'low', category: 'style', description: 'd', suggestion: 's' }
    ],
    overallScore,
    summary: 'ok'
  },
  testCoverage: {
    file,
    hasTests: false,
    testFiles: [],
    untestedPaths: ['critical', 'high', 'low'].map(priority => ({
      type: 'function', location: 'f', priority, reasoning: 'r', suggestedTest: 't'
    })),
    coverageEstimate,
    summary: 'ok'
  },
  refactorings: {
    file,
    suggestions: [
      { type: 'simplify', location: 'f', impact: 'low', description: 'd', before: 'a', after: 'b', benefits: 'c' }
    ],
    summary: 'ok'
  }
});

/** The agent's report, with wrong totals on purpose: the orchestrator must replace them */
const reportOf = (...fileReviews: unknown[]) => ({
  pullRequest: { owner: 'x', repo: 'y', number: 0 },
  fileReviews,
  summary: { totalFiles: 0, overallScore: 0, criticalIssues: 0, highPriorityTests: 0, refactoringOpportunities: 0 },
  recommendations: [],
  metadata: { analyzedAt: '', duration: 0, agentVersions: {} }
});

const createOrchestrator = (options: OrchestratorOptions = {}) =>
  new CodeReviewOrchestrator({ model: 'test-model', maxRetries: 1, retryDelayMs: 1, rateLimits: {}, ...options });

const review = (options?: OrchestratorOptions) => createOrchestrator(options).reviewPullRequest('o', 'r', 7);

describe('CodeReviewOrchestrator', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    mockQuery.mockReset();
  });

  describe('Configuration', () => {
    it('should initialize with default options', async () => {
      vi.stubEnv('ANTHROPIC_MODEL', 'env-model');
      respondWith(success(reportOf()));
      await new CodeReviewOrchestrator().reviewPullRequest('o', 'r', 7);
      expect(mockQuery.mock.calls[0]![0].options).toMatchObject({ model: 'env-model', maxTurns: 30 });
    });

    it('should fail clearly when no model is configured', () => {
      vi.stubEnv('ANTHROPIC_MODEL', '');
      expect(() => new CodeReviewOrchestrator()).toThrow(expect.objectContaining({ code: 'INVALID_CONFIG' }));
    });

    it('should not allow any tool that can write', async () => {
      respondWith(success(reportOf()));
      await review();
      const { allowedTools, tools, permissionMode } = mockQuery.mock.calls[0]![0].options!;
      expect(permissionMode).toBe('dontAsk');
      expect([...allowedTools!, ...(tools as string[])].join()).not.toMatch(/Bash|Write|Edit|create|update|push|merge|\*/);
    });

    it('should accept custom rate limit configuration', async () => {
      let running = 0;
      let mostRunning = 0;
      mockQuery.mockImplementation((async function* () {
        mostRunning = Math.max(mostRunning, ++running);
        await new Promise(resolve => setTimeout(resolve, 5));
        running--;
        yield success(reportOf());
      }) as unknown as typeof query);

      const orchestrator = createOrchestrator({ rateLimits: { maxConcurrent: 1, maxTokensPerMinute: 1_000_000 } });
      await Promise.all([1, 2, 3].map(pr => orchestrator.reviewPullRequest('o', 'r', pr)));
      expect(mockQuery).toHaveBeenCalledTimes(3);
      expect(mostRunning).toBe(1);
    });
  });

  describe('reviewPullRequest', () => {
    it('should fetch PR files from GitHub MCP', async () => {
      respondWith(success(reportOf()));
      await review();
      const { prompt, options } = mockQuery.mock.calls[0]![0];
      expect(options!.mcpServers).toHaveProperty('github');
      expect(options!.allowedTools).toContain('mcp__github__get_pull_request_files');
      expect(prompt).toContain('owner "o", repo "r" and pull_number 7');
    });

    it('should make all 3 subagents and their tools available', async () => {
      respondWith(success(reportOf()));
      await review();
      const { prompt, options } = mockQuery.mock.calls[0]![0];
      const agents = Object.entries(options!.agents!);
      expect(agents).toHaveLength(3);
      expect(options!.allowedTools).toContain('Task');
      for (const [name, agent] of agents) {
        expect(prompt).toContain(`Use the ${name} agent`);
        // In dontAsk mode, a subagent tool missing from allowedTools is silently refused
        expect(options!.allowedTools).toEqual(expect.arrayContaining(agent.tools!));
      }
    });

    it('should aggregate results into ReviewReport', async () => {
      respondWith(success(reportOf(fileReview('a.ts', 80, 40), fileReview('b.ts', 100, 100))));
      const report = await review();
      expect(report.pullRequest).toEqual({ owner: 'o', repo: 'r', number: 7 });
      expect(report.summary).toEqual({
        totalFiles: 2,
        overallScore: 84, // mean of 80*0.7 + 40*0.3 = 68 and 100
        criticalIssues: 2,
        highPriorityTests: 4,
        refactoringOpportunities: 2
      });
      expect(Date.parse(report.metadata.analyzedAt)).not.toBeNaN();
    });

    it('should list the most urgent recommendations first', async () => {
      const recommendations = ['low', 'high', 'critical', 'medium'].map(priority => ({
        priority, category: 'c', description: 'd', files: []
      }));
      respondWith(success({ ...reportOf(), recommendations }));
      expect((await review()).recommendations.map(r => r.priority)).toEqual(['critical', 'high', 'medium', 'low']);
    });

    it('should validate output with Zod schema', async () => {
      respondWith(success({ ...reportOf(), fileReviews: [{ file: 'a.ts' }] }));
      await expect(review()).rejects.toMatchObject({ name: 'ReviewError', code: 'VALIDATION_FAILED' });
    });
  });

  describe('Failure handling', () => {
    it('should leave a failed analysis out of the score', async () => {
      const partial = fileReview('a.ts', 80, 0);
      partial.testCoverage = { ...partial.testCoverage, untestedPaths: [], summary: unavailable };
      respondWith(success(reportOf(partial)));
      expect((await review()).summary.overallScore).toBe(80);
    });

    it('should fail when no file could be analyzed', async () => {
      const failed = fileReview('a.ts', 0, 0);
      failed.codeQuality.summary = unavailable;
      failed.testCoverage.summary = unavailable;
      respondWith(success(reportOf(failed)));
      await expect(review()).rejects.toMatchObject({ code: 'AGENT_FAILED' });
    });

    it.each([
      ['MCP error: Not Found: Resource not found', 'PR_NOT_FOUND'],
      ['MCP error: Bad credentials', 'GITHUB_API_ERROR']
    ])('should report an unreadable PR (%s)', async (text, code) => {
      respondWith(
        { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__github__get_pull_request', input: {} }] } },
        { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: text }] } },
        success(reportOf())
      );
      await expect(review()).rejects.toMatchObject({ code });
    });

    it.each([
      [{ type: 'result', subtype: 'error_max_turns', errors: [] }, 'AGENT_FAILED'],
      [{ type: 'result', subtype: 'error_max_structured_output_retries', errors: [] }, 'STRUCTURED_OUTPUT_FAILED'],
      [{ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 401' }, 'AGENT_FAILED'],
      [success(undefined), 'STRUCTURED_OUTPUT_FAILED']
    ])('should turn a failed run into a ReviewError (%#)', async (message, code) => {
      respondWith(message);
      await expect(review()).rejects.toMatchObject({ name: 'ReviewError', code });
    });

    it('should retry a failed run', async () => {
      respondWith(success(reportOf()));
      mockQuery.mockImplementationOnce(() => { throw new Error('connection reset'); });
      await expect(review({ maxRetries: 2 })).resolves.toMatchObject({ fileReviews: [] });
      expect(mockQuery).toHaveBeenCalledTimes(2);
    });

    it('should not retry when the PR does not exist', async () => {
      respondWith(
        { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id: 't1', name: 'mcp__github__get_pull_request', input: {} }] } },
        { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'Not Found' }] } },
        success(reportOf())
      );
      await expect(review({ maxRetries: 3 })).rejects.toMatchObject({ code: 'PR_NOT_FOUND' });
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('should cancel the agents after a timeout', async () => {
      mockQuery.mockImplementation((async function* () {
        await new Promise(() => {});
      }) as unknown as typeof query);
      await expect(review({ timeoutMs: 10 })).rejects.toMatchObject({ code: 'AGENT_TIMEOUT' });
      expect(mockQuery.mock.calls[0]![0].options!.abortController!.signal.aborted).toBe(true);
    });

    it.each([
      ['API Error: 400 {"error":{"message":"This key was not found."}}', 'INVALID_CONFIG', 1],
      ['API Error: 429 {"error":{"message":"Rate limited"}}', 'AGENT_FAILED', 2],
      ['API Error: 529 {"error":{"message":"Overloaded"}}', 'AGENT_FAILED', 2]
    ])('should stop at an API error (%s)', async (text, code, attempts) => {
      respondWith(
        { type: 'assistant', parent_tool_use_id: null, error: 'unknown', message: { content: [{ type: 'text', text }] } },
        { type: 'result', subtype: 'error_max_turns', errors: [] }
      );
      const { message } = JSON.parse(text.slice(text.indexOf('{'))).error;
      await expect(review({ maxRetries: 2 })).rejects.toMatchObject({ code, message: expect.stringContaining(message) });
      expect(mockQuery).toHaveBeenCalledTimes(attempts);
    });

    it('should wrap unexpected SDK errors', async () => {
      mockQuery.mockImplementation(() => { throw new Error('spawn failed'); });
      await expect(review()).rejects.toMatchObject({ code: 'AGENT_FAILED', message: expect.stringContaining('spawn failed') });
    });
  });
});
