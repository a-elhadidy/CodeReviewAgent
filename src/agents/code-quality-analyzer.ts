import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { CODE_QUALITY_ANALYZER_PROMPT } from '../prompts/index.js';

/**
 * Finds security, performance, bug-risk and maintainability problems.
 * Returns JSON matching CodeQualityResultSchema.
 */
export const codeQualityAnalyzer: AgentDefinition = {
  description:
    'Code quality and security reviewer. Use for every changed source file in a pull request to find security vulnerabilities, bugs, performance issues and best-practice violations, with line numbers, severities and a 0-100 score. Does not assess test coverage or suggest refactorings.',
  prompt: CODE_QUALITY_ANALYZER_PROMPT,
  tools: [
    'Read',
    'Grep',
    'Glob',
    'Skill',
    'mcp__github__get_file_contents',
    'mcp__eslint__lint-files'
  ],
  model: 'inherit'
};
