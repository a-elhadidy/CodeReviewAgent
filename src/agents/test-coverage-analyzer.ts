import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { TEST_COVERAGE_ANALYZER_PROMPT } from '../prompts/index.js';

/**
 * Compares source files with their tests to find untested behavior.
 * Returns JSON matching TestCoverageResultSchema.
 */
export const testCoverageAnalyzer: AgentDefinition = {
  description:
    'Test coverage reviewer. Use for every changed source file in a pull request to find untested functions, branches and edge cases, estimate the coverage percentage, and write specific test cases ranked by priority. Does not run tests or review code quality.',
  prompt: TEST_COVERAGE_ANALYZER_PROMPT,
  tools: ['Read', 'Grep', 'Glob', 'Skill', 'mcp__github__get_file_contents'],
  model: 'inherit'
};
