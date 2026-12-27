import {
  query,
  type AgentDefinition,
  type Options,
  type SDKMessage,
  type SDKResultMessage
} from '@anthropic-ai/claude-agent-sdk';
import { codeQualityAnalyzer, refactoringSuggester, testCoverageAnalyzer } from './agents/index.js';
import { mcpServersConfig } from './config/mcp.config.js';
import { ANALYSIS_UNAVAILABLE, buildOrchestratorPrompt } from './prompts/index.js';
import { ReviewReportJSONSchema, ReviewReportSchema, type ReviewReport } from './types/report-types.js';
import { ErrorCodes, ReviewError, formatError, withRetry, withTimeout } from './utils/error-handler.js';
import { logger, logReviewComplete, logReviewError, logReviewStart } from './utils/logger.js';
import { RateLimiter, globalRateLimiter, withRateLimit, type RateLimiterConfig } from './utils/rate-limiter.js';
import { buildSdkEnv } from './utils/sdk-env.js';

/** Subagents by the name the orchestrator prompt uses to invoke them */
const SUBAGENTS: Record<string, AgentDefinition> = {
  'code-quality-analyzer': codeQualityAnalyzer,
  'test-coverage-analyzer': testCoverageAnalyzer,
  'refactoring-suggester': refactoringSuggester
};

const AGENT_VERSIONS: Record<string, string> = {
  orchestrator: '1.0.0',
  'code-quality-analyzer': '1.0.0',
  'test-coverage-analyzer': '1.0.0',
  'refactoring-suggester': '1.0.0'
};

const GET_PULL_REQUEST = 'mcp__github__get_pull_request';

/** Built-in tools that exist in the session. There is no Bash, Write, Edit or web access. */
const BUILT_IN_TOOLS = ['Task', 'Skill', 'Read', 'Grep', 'Glob'];

/**
 * Tools that run without asking. This must also cover the subagents' tools.
 * The GitHub server can write to repositories, so only its read tools are listed.
 */
const ALLOWED_TOOLS = [
  ...BUILT_IN_TOOLS,
  GET_PULL_REQUEST,
  'mcp__github__get_pull_request_files',
  'mcp__github__get_file_contents',
  'mcp__eslint__lint-files'
];

/** Weights for combining a file's quality score and coverage estimate into the overall score */
const QUALITY_WEIGHT = 0.7;
const COVERAGE_WEIGHT = 0.3;

/**
 * Rough number of tokens one review uses per minute. The SDK makes the API calls itself, so
 * the rate limiter controls when whole reviews start, not the single calls inside a review.
 */
const ESTIMATED_TOKENS_PER_REVIEW = 50_000;

/** Errors that would only happen again */
const PERMANENT_ERRORS: string[] = [ErrorCodes.PR_NOT_FOUND, ErrorCodes.INVALID_CONFIG];

const PRIORITY_ORDER = ['critical', 'high', 'medium', 'low'] as const;

/**
 * Orchestrator configuration options
 */
export interface OrchestratorOptions {
  /** Model for the orchestrator and all subagents (default: ANTHROPIC_MODEL) */
  model?: string;
  /** Maximum orchestrator turns. Subagent turns are not counted. (default: 30) */
  maxTurns?: number;
  /** Directory that contains .claude/skills (default: PROJECT_ROOT, then the working directory) */
  projectRoot?: string;
  /** Time limit for one review attempt in milliseconds (default: 15 minutes) */
  timeoutMs?: number;
  /** Maximum attempts per review, including the first. Each attempt costs a full review. (default: 2) */
  maxRetries?: number;
  /** Base delay between attempts in milliseconds (default: 2000) */
  retryDelayMs?: number;
  /** Limits for this orchestrator only (default: the limiter shared by the whole process) */
  rateLimits?: Partial<RateLimiterConfig>;
}

/**
 * Main Code Review Orchestrator
 * Coordinates subagents to analyze pull requests and generate comprehensive reports
 */
export class CodeReviewOrchestrator {
  private readonly model: string;
  private readonly maxTurns: number;
  private readonly projectRoot: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly rateLimiter: RateLimiter;

  constructor(options: OrchestratorOptions = {}) {
    const model = options.model ?? process.env.ANTHROPIC_MODEL;
    if (!model) {
      throw new ReviewError(
        'No model configured. Set ANTHROPIC_MODEL in your .env file.',
        ErrorCodes.INVALID_CONFIG
      );
    }
    this.model = model;
    this.maxTurns = options.maxTurns ?? 30;
    this.projectRoot = options.projectRoot ?? (process.env.PROJECT_ROOT || process.cwd());
    this.timeoutMs = options.timeoutMs ?? 15 * 60_000;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 2000;
    this.rateLimiter = options.rateLimits ? new RateLimiter(options.rateLimits) : globalRateLimiter;
  }

  /**
   * Review a pull request using parallel subagent analysis
   * @param owner - Repository owner
   * @param repo - Repository name
   * @param prNumber - Pull request number
   * @returns Complete review report
   * @throws ReviewError if the PR cannot be read or no valid report can be produced
   */
  async reviewPullRequest(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<ReviewReport> {
    const startedAt = Date.now();
    logReviewStart(owner, repo, prNumber);

    try {
      const findings = await withRetry(
        () => withRateLimit(
          this.rateLimiter,
          () => this.attemptReview(owner, repo, prNumber),
          ESTIMATED_TOKENS_PER_REVIEW
        ),
        this.maxRetries,
        this.retryDelayMs,
        error => !(error instanceof ReviewError && PERMANENT_ERRORS.includes(error.code))
      );
      const report: ReviewReport = {
        ...findings,
        metadata: {
          analyzedAt: new Date(startedAt).toISOString(),
          duration: Date.now() - startedAt,
          agentVersions: AGENT_VERSIONS
        }
      };

      logReviewComplete(owner, repo, prNumber, report.summary.overallScore, report.metadata.duration);
      return report;
    } catch (error) {
      const reviewError = toReviewError(error);
      logReviewError(owner, repo, prNumber, reviewError);
      throw reviewError;
    }
  }

  /** Run the agents once and turn their result into a validated report */
  private async attemptReview(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<Omit<ReviewReport, 'metadata'>> {
    const abortController = new AbortController();
    try {
      const { result, prFetchError } = await withTimeout(
        () => this.runAgents(buildOrchestratorPrompt(owner, repo, prNumber), abortController),
        this.timeoutMs,
        `The review did not finish within ${Math.round(this.timeoutMs / 1000)} seconds`
      );
      if (prFetchError !== undefined) {
        throw new ReviewError(
          `Could not read PR #${prNumber} in ${owner}/${repo}: ${prFetchError}`,
          /not found/i.test(prFetchError) ? ErrorCodes.PR_NOT_FOUND : ErrorCodes.GITHUB_API_ERROR
        );
      }

      const draft = parseReport(result);
      return {
        // Set in code instead of by the model, so these values are always correct
        pullRequest: { owner, repo, number: prNumber },
        fileReviews: draft.fileReviews,
        summary: summarize(draft.fileReviews),
        recommendations: [...draft.recommendations].sort(
          (a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority)
        )
      };
    } catch (error) {
      // After a timeout the agents are still running, and still costing money
      abortController.abort();
      logger.warn('Review attempt failed', { error: formatError(error) });
      throw error;
    }
  }

  private buildQueryOptions(): Options {
    return {
      model: this.model,
      agents: SUBAGENTS,
      mcpServers: mcpServersConfig,
      tools: BUILT_IN_TOOLS,
      allowedTools: ALLOWED_TOOLS,
      // The reviewed code is untrusted, so keep credentials out of the agents' reach
      disallowedTools: ['Read(./.env)', 'Read(./.env.*)'],
      // For unattended runs: refuse anything not in allowedTools instead of prompting for it
      permissionMode: 'dontAsk',
      outputFormat: { type: 'json_schema', schema: ReviewReportJSONSchema },
      maxTurns: this.maxTurns,
      cwd: this.projectRoot,
      // Needed to load the skills in .claude/skills
      settingSources: ['project'],
      env: buildSdkEnv()
    };
  }

  /** Run the query to completion, logging subagent progress along the way */
  private async runAgents(
    prompt: string,
    abortController: AbortController
  ): Promise<{ result: SDKResultMessage; prFetchError: string | undefined }> {
    const pendingCalls = new Map<string, { label: string; startedAt: number }>();
    let prFetchError: string | undefined;
    let result: SDKResultMessage | undefined;

    for await (const message of query({
      prompt,
      options: { ...this.buildQueryOptions(), abortController }
    })) {
      if (message.type === 'system' && message.subtype === 'init') {
        const failed = message.mcp_servers.filter(server => server.status === 'failed');
        if (failed.length > 0) {
          logger.warn('MCP servers failed to start', { servers: failed.map(server => server.name) });
        }
      }

      if (message.type === 'assistant' && message.error && !message.parent_tool_use_id) {
        // Stop here. Otherwise the SDK keeps asking for the report until maxTurns is reached.
        throw toApiError(message.message.content as ContentBlock[]);
      }

      for (const call of getToolCalls(message)) {
        const label = call.name === 'Task' ? String(call.input.subagent_type) : call.name;
        pendingCalls.set(call.id, { label, startedAt: Date.now() });
        if (call.name === 'Task') {
          logger.info(`Subagent started: ${label}`, { task: call.input.description });
        }
      }

      for (const toolResult of getToolResults(message)) {
        const call = pendingCalls.get(toolResult.id);
        if (!call) continue;
        pendingCalls.delete(toolResult.id);

        if (call.label === GET_PULL_REQUEST) {
          prFetchError = toolResult.isError ? toolResult.text : undefined;
        }
        if (toolResult.isError) {
          logger.warn(`Call failed: ${call.label}`, { error: toolResult.text.slice(0, 500) });
        } else if (call.label in SUBAGENTS) {
          logger.info(`Subagent finished: ${call.label}`, { durationMs: Date.now() - call.startedAt });
        }
      }

      if (message.type === 'result') result = message;
    }

    if (!result) {
      throw new ReviewError('The agent run ended without a result', ErrorCodes.AGENT_FAILED);
    }
    logger.info('Agent run finished', { turns: result.num_turns, costUsd: result.total_cost_usd });
    return { result, prFetchError };
  }
}

/** Validate the final message of the agent run against ReviewReportSchema */
function parseReport(result: SDKResultMessage): ReviewReport {
  if (result.subtype !== 'success') {
    throw new ReviewError(
      `The agent run failed: ${result.subtype}`,
      result.subtype === 'error_max_structured_output_retries'
        ? ErrorCodes.STRUCTURED_OUTPUT_FAILED
        : ErrorCodes.AGENT_FAILED,
      { errors: result.errors }
    );
  }
  if (result.is_error) {
    throw new ReviewError(`The agent run failed: ${result.result}`, ErrorCodes.AGENT_FAILED);
  }
  if (result.structured_output === undefined) {
    throw new ReviewError('The agent returned no structured report', ErrorCodes.STRUCTURED_OUTPUT_FAILED);
  }

  const parsed = ReviewReportSchema.safeParse(result.structured_output);
  if (!parsed.success) {
    throw new ReviewError('The report does not match ReviewReportSchema', ErrorCodes.VALIDATION_FAILED, {
      issues: parsed.error.issues
    });
  }
  return parsed.data;
}

const isAvailable = (analysis: { summary: string }): boolean =>
  !analysis.summary.startsWith(ANALYSIS_UNAVAILABLE);

/**
 * Calculate the report totals from the findings.
 * Unavailable analyses are left out of the score instead of counting as 0.
 */
function summarize(fileReviews: ReviewReport['fileReviews']): ReviewReport['summary'] {
  const fileScores: number[] = [];

  for (const { file, codeQuality, testCoverage, refactorings } of fileReviews) {
    const missing = Object.entries({ codeQuality, testCoverage, refactorings })
      .filter(([, analysis]) => !isAvailable(analysis))
      .map(([name]) => name);
    if (missing.length > 0) logger.warn('Review is incomplete', { file, missing });

    const hasQuality = isAvailable(codeQuality);
    const hasCoverage = isAvailable(testCoverage);
    if (hasQuality && hasCoverage) {
      fileScores.push(
        codeQuality.overallScore * QUALITY_WEIGHT + testCoverage.coverageEstimate * COVERAGE_WEIGHT
      );
    } else if (hasQuality) {
      fileScores.push(codeQuality.overallScore);
    } else if (hasCoverage) {
      fileScores.push(testCoverage.coverageEstimate);
    }
  }

  if (fileReviews.length > 0 && fileScores.length === 0) {
    throw new ReviewError('No file could be scored because the subagents failed', ErrorCodes.AGENT_FAILED);
  }

  const issues = fileReviews.flatMap(review => review.codeQuality.issues);
  const testGaps = fileReviews.flatMap(review => review.testCoverage.untestedPaths);

  return {
    totalFiles: fileReviews.length,
    // A PR without reviewable code has nothing to mark down
    overallScore: fileScores.length > 0
      ? Math.round(fileScores.reduce((sum, score) => sum + score, 0) / fileScores.length)
      : 100,
    criticalIssues: issues.filter(issue => issue.severity === 'critical').length,
    highPriorityTests: testGaps.filter(gap => gap.priority === 'critical' || gap.priority === 'high').length,
    refactoringOpportunities: fileReviews.flatMap(review => review.refactorings.suggestions).length
  };
}

/** Describe a failed Claude API call, which the SDK reports as an assistant message */
function toApiError(content: ContentBlock[]): ReviewError {
  const text = content.map(block => (block.type === 'text' ? block.text : '')).join(' ').trim();
  const reason = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1] ?? text;
  // Client errors other than 429 (rate limit) and 408 (timeout) will not go away by retrying
  if (/\b4(?!29|08)\d\d\b/.test(text.slice(0, 30))) {
    return new ReviewError(
      `The Claude API rejected the request: ${reason}\nCheck ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL and ANTHROPIC_MODEL in your .env file.`,
      ErrorCodes.INVALID_CONFIG
    );
  }
  return new ReviewError(`The Claude API call failed: ${reason}`, ErrorCodes.AGENT_FAILED);
}

function toReviewError(error: unknown): ReviewError {
  if (error instanceof ReviewError) {
    // Report why the last attempt failed. That is more useful than "retries exhausted".
    return error.code === ErrorCodes.RETRY_EXHAUSTED ? toReviewError(error.metadata?.lastError) : error;
  }
  const message = error instanceof Error ? error.message : String(error);
  return new ReviewError(`The agent run failed: ${message}`, ErrorCodes.AGENT_FAILED, { cause: error });
}

/**
 * The parts of a message's content blocks used here. The SDK takes these types from
 * @anthropic-ai/sdk, which is not a dependency of this project, so they would be `any`.
 */
type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input?: unknown }
  | {
      type: 'tool_result';
      tool_use_id: string;
      is_error?: boolean;
      content?: string | Array<{ type: string; text?: string }>;
    };

interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** Tool calls made by the orchestrator itself, not by its subagents */
function getToolCalls(message: SDKMessage): ToolCall[] {
  if (message.type !== 'assistant' || message.parent_tool_use_id) return [];
  const content = message.message.content as ContentBlock[];
  return content.flatMap(block =>
    block.type === 'tool_use'
      ? [{ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> }]
      : []
  );
}

/** Results of the orchestrator's own tool calls */
function getToolResults(message: SDKMessage): Array<{ id: string; isError: boolean; text: string }> {
  if (message.type !== 'user' || message.parent_tool_use_id) return [];
  const content = message.message.content as string | ContentBlock[];
  if (typeof content === 'string') return [];
  return content.flatMap(block => {
    if (block.type !== 'tool_result') return [];
    const text = typeof block.content === 'string'
      ? block.content
      : (block.content ?? []).map(part => part.text ?? '').join('\n');
    return [{ id: block.tool_use_id, isError: block.is_error === true, text }];
  });
}
